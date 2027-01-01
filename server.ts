import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { generateBridgeScript } from './server/bridgeScript.ts';
import { MinecraftManager } from './server/mcManager.ts';
import type {
  AgentInfo,
  AlertSettings,
  AuthStateResponse,
  LogLevel,
  ServerAction,
  ServerAlert,
  ServerConfig,
  ServerStatus,
  TelemetryPoint,
  WsClientMessage,
  WsServerMessage,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const FCM_PROJECT_ID = 'trim-buttress-43zd3';

// Admin passcode handling:
// - If ADMIN_PASSCODE is set in process.env, it ALWAYS takes precedence.
// - Otherwise, allow a one-time first-run claim hashed via scrypt + random salt (never plaintext).
function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}
let claimedPasscodeHash: { salt: Buffer; hash: Buffer } | null = null;

function hashSecret(secret: string): { salt: Buffer; hash: Buffer } {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(secret, salt, 64);
  return { salt, hash };
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPasscode(candidate: string): boolean {
  if (!candidate || typeof candidate !== 'string') return false;
  const envPass = getEnvPasscode();
  if (envPass.length > 0) {
    return safeEqualString(candidate, envPass);
  }
  if (!claimedPasscodeHash) return false;
  const candidateHash = crypto.scryptSync(candidate, claimedPasscodeHash.salt, 64);
  if (candidateHash.length !== claimedPasscodeHash.hash.length) return false;
  return crypto.timingSafeEqual(candidateHash, claimedPasscodeHash.hash);
}

function isPasscodeConfigured(): boolean {
  return getEnvPasscode().length > 0 || claimedPasscodeHash !== null;
}

// In-memory session tokens (kept in React memory on client, never localStorage).
interface SessionInfo {
  token: string;
  createdAt: number;
  expiresAt: number;
}
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const sessions = new Map<string, SessionInfo>();

function createSession(): SessionInfo {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const info: SessionInfo = { token, createdAt: now, expiresAt: now + SESSION_TTL_MS };
  sessions.set(token, info);
  return info;
}

function validateToken(token: string | null | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  const info = sessions.get(token);
  if (!info) return false;
  if (Date.now() > info.expiresAt) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

// Simple per-IP rate limiter for auth routes
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = authAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 8;
}

// Laptop pairing token
let agentPairingToken = (process.env.AGENT_PAIRING_TOKEN || '').trim() || crypto.randomBytes(20).toString('hex');

// Registered FCM device tokens synced by authenticated admin clients (max 10)
const fcmTokens = new Set<string>();

async function dispatchFcmPush(alert: ServerAlert): Promise<{ sent: number; configured: boolean }> {
  const accessToken = (process.env.FCM_V1_ACCESS_TOKEN || '').trim();
  if (!accessToken || fcmTokens.size === 0) {
    return { sent: 0, configured: Boolean(accessToken) };
  }
  const url = `https://fcm.googleapis.com/v1/projects/${FCM_PROJECT_ID}/messages:send`;
  let sent = 0;
  for (const deviceToken of Array.from(fcmTokens)) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: {
            token: deviceToken,
            notification: {
              title: alert.title,
              body: alert.body,
            },
            data: {
              category: alert.category,
              severity: alert.severity,
              url: '/',
            },
            webpush: {
              fcm_options: { link: '/' },
              notification: {
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
              },
            },
          },
        }),
      });
      if (resp.ok) {
        sent += 1;
      } else if (resp.status === 404 || resp.status === 410) {
        fcmTokens.delete(deviceToken);
      }
    } catch {
      // network error during optional push dispatch
    }
  }
  return { sent, configured: true };
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

// Security headers (no X-Frame-Options so AI Studio preview iframe works seamlessly)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

const server = http.createServer(app);
const wsClients = new Set<WebSocket>();
let activeAgentSocket: WebSocket | null = null;

function broadcastToClients(msg: WsServerMessage): void {
  const raw = JSON.stringify(msg);
  for (const client of wsClients) {
    if (client.readyState === 1) {
      client.send(raw);
    }
  }
}

const manager = new MinecraftManager(broadcastToClients, (alert) => {
  void dispatchFcmPush(alert);
});

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!validateToken(token)) {
    res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir. Silakan masuk kembali.' });
    return;
  }
  next();
}

function getPublicBaseUrl(req: Request): string {
  const configured = (process.env.APP_URL || '').trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  return `${protoHeader}://${host}`;
}

function toWsEndpoint(baseHttpUrl: string): string {
  const wsUrl = baseHttpUrl.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${wsUrl}/ws/agent`;
}

// --- Auth Endpoints ---
app.get('/api/auth/state', (req, res) => {
  const token = extractBearer(req);
  const authenticated = validateToken(token);
  const payload: AuthStateResponse = {
    authState: authenticated ? 'authenticated' : isPasscodeConfigured() ? 'login_required' : 'setup_required',
    envPasscodeActive: getEnvPasscode().length > 0,
    appUrl: getPublicBaseUrl(req),
    wsClients: wsClients.size,
  };
  res.json(payload);
});

app.post('/api/auth/setup', (req, res) => {
  if (isPasscodeConfigured()) {
    res.status(409).json({ error: 'PIN admin sudah dikonfigurasi. Silakan masuk dengan PIN tersebut.' });
    return;
  }
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Terlalu banyak percobaan. Tunggu 1 menit lalu coba lagi.' });
    return;
  }
  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (passcode.length < 4 || passcode.length > 64) {
    res.status(400).json({ error: 'PIN atau kata sandi harus terdiri dari 4 hingga 64 karakter.' });
    return;
  }
  claimedPasscodeHash = hashSecret(passcode);
  const session = createSession();
  res.json({ token: session.token, expiresAt: session.expiresAt });
});

app.post('/api/auth/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(ip)) {
    res.status(429).json({ error: 'Terlalu banyak percobaan gagal. Tunggu 1 menit lalu coba lagi.' });
    return;
  }
  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
  if (!verifyPasscode(passcode)) {
    res.status(401).json({ error: 'PIN atau kata sandi admin salah.' });
    return;
  }
  const session = createSession();
  res.json({ token: session.token, expiresAt: session.expiresAt });
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  const token = extractBearer(req);
  if (token) sessions.delete(token);
  res.json({ ok: true });
});

app.post('/api/auth/change-passcode', requireAuth, (req, res) => {
  if (getEnvPasscode().length > 0) {
    res.status(400).json({ error: 'PIN diatur lewat variabel environment ADMIN_PASSCODE di Settings → Secrets.' });
    return;
  }
  const current = typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode.trim() : '';
  const nextPass = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';
  if (!verifyPasscode(current)) {
    res.status(401).json({ error: 'PIN saat ini tidak sesuai.' });
    return;
  }
  if (nextPass.length < 4 || nextPass.length > 64) {
    res.status(400).json({ error: 'PIN baru harus 4 hingga 64 karakter.' });
    return;
  }
  claimedPasscodeHash = hashSecret(nextPass);
  sessions.clear();
  const session = createSession();
  res.json({ token: session.token, expiresAt: session.expiresAt });
});

// --- Server Control Endpoints ---
app.get('/api/status', requireAuth, (_req, res) => {
  res.json(manager.getSnapshot());
});

app.post('/api/server/action', requireAuth, async (req, res) => {
  const action = req.body?.action as ServerAction;
  const allowed: ServerAction[] = ['start', 'stop', 'restart', 'kill', 'save'];
  if (!allowed.includes(action)) {
    res.status(400).json({ error: 'Aksi server tidak valid.' });
    return;
  }
  try {
    await manager.performAction(action, 'Admin');
    res.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan aksi server.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/server/command', requireAuth, async (req, res) => {
  const command = typeof req.body?.command === 'string' ? req.body.command : '';
  try {
    const output = await manager.executeCommand(command, 'Admin');
    res.json({ ok: true, output });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal mengirim perintah.';
    res.status(400).json({ error: message });
  }
});

app.patch('/api/config', requireAuth, (req, res) => {
  const patch = (req.body || {}) as Partial<ServerConfig> & { rconPassword?: string };
  const updated = manager.updateConfig(patch, 'Admin');
  res.json({ ok: true, config: updated });
});

// --- Push Notification & FCM Relay Endpoints ---
app.get('/api/notifications/status', requireAuth, (_req, res) => {
  res.json({
    fcmServerConfigured: Boolean((process.env.FCM_V1_ACCESS_TOKEN || '').trim()),
    registeredDevices: fcmTokens.size,
    alertSettings: manager.getSnapshot().alertSettings,
  });
});

app.patch('/api/notifications/settings', requireAuth, (req, res) => {
  const patch = (req.body || {}) as Partial<AlertSettings>;
  const updated = manager.updateAlertSettings(patch);
  res.json({ ok: true, alertSettings: updated });
});

app.post('/api/notifications/register', requireAuth, (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (token.length < 16 || token.length > 512) {
    res.status(400).json({ error: 'Token perangkat FCM tidak valid.' });
    return;
  }
  if (fcmTokens.size >= 10 && !fcmTokens.has(token)) {
    const oldest = fcmTokens.values().next().value;
    if (oldest) fcmTokens.delete(oldest);
  }
  fcmTokens.add(token);
  res.json({ ok: true, registeredDevices: fcmTokens.size });
});

app.delete('/api/notifications/unregister', requireAuth, (req, res) => {
  const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
  if (token) fcmTokens.delete(token);
  res.json({ ok: true, registeredDevices: fcmTokens.size });
});

app.post('/api/notifications/test', requireAuth, async (_req, res) => {
  const alert = manager.triggerTestAlert();
  const pushResult = await dispatchFcmPush(alert);
  res.json({ ok: true, alert, push: pushResult });
});

// --- Laptop Bridge Helpers & Endpoints (WebSocket + HTTPS Relay Fallback) ---
const httpCommandQueue: Record<string, unknown>[] = [];
let lastHttpAgentHeartbeat = 0;
let httpAgentActive = false;

function requireAgentToken(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  if (!token || !safeEqualString(token, agentPairingToken)) {
    res.status(401).json({ error: 'Token pairing tidak valid.' });
    return;
  }
  next();
}

function processAgentEvent(msg: Record<string, unknown>): void {
  if (msg.type === 'agent:log') {
    const allowedLevels: LogLevel[] = ['info', 'warn', 'error', 'command', 'chat', 'system', 'join'];
    const rawLevel = String(msg.level || 'info') as LogLevel;
    const level: LogLevel = allowedLevels.includes(rawLevel) ? rawLevel : 'info';
    manager.onAgentLog(level, String(msg.source || 'MC').slice(0, 16), String(msg.message || '').slice(0, 2000));
  } else if (msg.type === 'agent:status') {
    const allowedStatus: ServerStatus[] = ['offline', 'starting', 'online', 'stopping', 'error'];
    const rawStatus = String(msg.status || 'offline') as ServerStatus;
    const status: ServerStatus = allowedStatus.includes(rawStatus) ? rawStatus : 'offline';
    const startedAt = typeof msg.startedAt === 'number' ? msg.startedAt : null;
    const lastError = typeof msg.lastError === 'string' ? msg.lastError.slice(0, 300) : null;
    manager.onAgentStatus(status, startedAt, lastError);
  } else if (msg.type === 'agent:telemetry') {
    const point: Omit<TelemetryPoint, 'ts'> = {
      cpu: Number(msg.cpu) || 0,
      ramUsedMb: Number(msg.ramUsedMb) || 0,
      ramTotalMb: Number(msg.ramTotalMb) || 1024,
      tps: Number(msg.tps) || 0,
      players: Number(msg.players) || 0,
    };
    manager.onAgentTelemetry(point, Number(msg.uptimeSec) || 0);
  }
}

setInterval(() => {
  if (httpAgentActive && Date.now() - lastHttpAgentHeartbeat > 15_000) {
    httpAgentActive = false;
    if (!activeAgentSocket) {
      manager.setAgentRelay(null);
      manager.onAgentDisconnected();
    }
  }
}, 5000);

function sanitizeCustomBaseUrl(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return fallback;
  }
}

// Public diagnostic endpoint used by mc-bridge.mjs to detect ais-dev/proxy auth gates cleanly
app.get('/api/agent/ping', (_req, res) => {
  res.json({ ok: true, service: 'minedeck-bridge' });
});

app.post('/api/agent/http/auth', requireAgentToken, (req, res) => {
  if (activeAgentSocket) {
    const prev = activeAgentSocket;
    activeAgentSocket = null;
    prev.close(1000, 'Switched to HTTP relay');
  }
  lastHttpAgentHeartbeat = Date.now();
  httpAgentActive = true;
  httpCommandQueue.length = 0;
  manager.setAgentRelay({
    send: (payload) => {
      httpCommandQueue.push(payload);
      if (httpCommandQueue.length > 40) httpCommandQueue.shift();
    },
    isConnected: () => httpAgentActive && Date.now() - lastHttpAgentHeartbeat <= 15_000,
  });
  manager.onAgentConnected((req.body?.info || {}) as Partial<AgentInfo>);
  res.json({ ok: true });
});

app.post('/api/agent/http/sync', requireAgentToken, (req, res) => {
  lastHttpAgentHeartbeat = Date.now();
  httpAgentActive = true;
  const events = Array.isArray(req.body?.events) ? req.body.events.slice(0, 100) : [];
  for (const ev of events) {
    if (ev && typeof ev === 'object') {
      processAgentEvent(ev as Record<string, unknown>);
    }
  }
  const commands = httpCommandQueue.splice(0, 20);
  res.json({ ok: true, commands });
});

app.get('/api/agent/info', requireAuth, (req, res) => {
  const baseUrl = getPublicBaseUrl(req);
  res.json({
    baseUrl,
    wsEndpoint: toWsEndpoint(baseUrl),
    isPrivateDevUrl: baseUrl.includes('ais-dev-'),
    pairingToken: agentPairingToken,
    tokenFromEnv: Boolean((process.env.AGENT_PAIRING_TOKEN || '').trim()),
  });
});

app.post('/api/agent/rotate-token', requireAuth, (_req, res) => {
  if ((process.env.AGENT_PAIRING_TOKEN || '').trim()) {
    res.status(400).json({ error: 'Token pairing dikunci oleh environment variable AGENT_PAIRING_TOKEN.' });
    return;
  }
  agentPairingToken = crypto.randomBytes(20).toString('hex');
  httpAgentActive = false;
  httpCommandQueue.length = 0;
  if (activeAgentSocket) {
    activeAgentSocket.close(1008, 'Token rotated');
    activeAgentSocket = null;
  }
  res.json({ ok: true, pairingToken: agentPairingToken });
});

app.get('/api/agent/download', requireAuth, (req, res) => {
  const defaultBase = getPublicBaseUrl(req);
  const targetBase = sanitizeCustomBaseUrl(req.query.baseUrl, defaultBase);
  const script = generateBridgeScript(targetBase, agentPairingToken);
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mc-bridge.mjs"');
  res.send(script);
});

// --- WebSocket Servers (/ws/client and /ws/agent) ---
const clientWss = new WebSocketServer({ noServer: true });
const agentWss = new WebSocketServer({ noServer: true });
const wsAlive = new WeakMap<WebSocket, boolean>();

const wsHeartbeatTimer = setInterval(() => {
  for (const ws of clientWss.clients) {
    if (wsAlive.get(ws) === false) {
      ws.terminate();
      continue;
    }
    wsAlive.set(ws, false);
    ws.ping();
  }
  for (const ws of agentWss.clients) {
    if (wsAlive.get(ws) === false) {
      ws.terminate();
      continue;
    }
    wsAlive.set(ws, false);
    ws.ping();
  }
}, 25_000);
wsHeartbeatTimer.unref?.();

server.on('upgrade', (request, socket, head) => {
  const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  if (reqUrl.pathname === '/ws/client') {
    clientWss.handleUpgrade(request, socket, head, (ws) => {
      clientWss.emit('connection', ws, request);
    });
  } else if (reqUrl.pathname === '/ws/agent') {
    agentWss.handleUpgrade(request, socket, head, (ws) => {
      agentWss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

clientWss.on('connection', (ws) => {
  wsAlive.set(ws, true);
  ws.on('pong', () => wsAlive.set(ws, true));
  let authed = false;
  const authTimeout = setTimeout(() => {
    if (!authed) {
      ws.send(JSON.stringify({ type: 'auth:error', message: 'Waktu autentikasi habis.' }));
      ws.close(1008, 'Auth timeout');
    }
  }, 8000);

  ws.on('message', async (data) => {
    let msg: WsClientMessage;
    try {
      msg = JSON.parse(String(data)) as WsClientMessage;
    } catch {
      return;
    }

    if (msg.type === 'auth') {
      if (!validateToken(msg.token)) {
        ws.send(JSON.stringify({ type: 'auth:error', message: 'Token sesi tidak valid.' }));
        ws.close(1008, 'Unauthorized');
        return;
      }
      authed = true;
      clearTimeout(authTimeout);
      wsClients.add(ws);
      ws.send(JSON.stringify({ type: 'auth:ok', snapshot: manager.getSnapshot() }));
      return;
    }

    if (!authed) return;

    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }));
      return;
    }

    if (msg.type === 'action') {
      try {
        await manager.performAction(msg.action, 'Admin');
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', message: err instanceof Error ? err.message : 'Aksi gagal.' }));
      }
      return;
    }

    if (msg.type === 'command') {
      try {
        await manager.executeCommand(msg.command, 'Admin');
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', message: err instanceof Error ? err.message : 'Perintah gagal.' }));
      }
    }
  });

  ws.on('close', () => {
    clearTimeout(authTimeout);
    wsClients.delete(ws);
  });
});

agentWss.on('connection', (ws) => {
  wsAlive.set(ws, true);
  ws.on('pong', () => wsAlive.set(ws, true));
  let authed = false;
  const authTimeout = setTimeout(() => {
    if (!authed) ws.close(1008, 'Auth timeout');
  }, 8000);

  ws.on('message', (data) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(data)) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'agent:auth') {
      const candidate = typeof msg.token === 'string' ? msg.token : '';
      if (!safeEqualString(candidate, agentPairingToken)) {
        ws.send(JSON.stringify({ type: 'auth:error', message: 'Token pairing tidak valid.' }));
        ws.close(1008, 'Invalid pairing token');
        return;
      }
      authed = true;
      clearTimeout(authTimeout);
      httpAgentActive = false;
      httpCommandQueue.length = 0;
      if (activeAgentSocket && activeAgentSocket !== ws) {
        activeAgentSocket.close(1000, 'Replaced by new connection');
      }
      activeAgentSocket = ws;
      manager.setAgentRelay({
        send: (payload) => {
          if (ws.readyState === 1) ws.send(JSON.stringify(payload));
        },
        isConnected: () => ws.readyState === 1,
      });
      manager.onAgentConnected((msg.info || {}) as Partial<AgentInfo>);
      ws.send(JSON.stringify({ type: 'auth:ok' }));
      return;
    }

    if (!authed) return;

    processAgentEvent(msg);
  });

  ws.on('close', () => {
    clearTimeout(authTimeout);
    if (activeAgentSocket === ws) {
      activeAgentSocket = null;
      if (!httpAgentActive) {
        manager.setAgentRelay(null);
        manager.onAgentDisconnected();
      }
    }
  });
});

// --- Frontend Serving ---
async function start(): Promise<void> {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[MineDeck] Berjalan di http://localhost:${PORT}`);
  });
}

process.on('SIGTERM', () => {
  manager.dispose();
  server.close();
});

start().catch((err) => {
  console.error('[MineDeck] Gagal memulai server:', err);
  process.exit(1);
});
