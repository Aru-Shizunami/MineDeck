export function generateBridgeScript(baseHttpUrl: string, pairingToken: string): string {
  const cleanHttp = baseHttpUrl.replace(/\/+$/, '');
  const wsEndpoint = cleanHttp.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + '/ws/agent';
  const safeHttp = JSON.stringify(cleanHttp);
  const safeWs = JSON.stringify(wsEndpoint);
  const safeToken = JSON.stringify(pairingToken);

  return `#!/usr/bin/env node
/**
 * MineDeck Linux / Laptop Bridge Agent (mc-bridge.mjs)
 *
 * Fitur:
 *  - Terhubung ke server Minecraft yang SUDAH BERJALAN di Linux tanpa restart:
 *      * Otomatis membaca server.properties untuk RCON (enable-rcon=true)
 *      * Atau kirim command ke sesi screen/tmux (MC_SCREEN=nama / MC_TMUX=nama)
 *      * Streaming real-time dari logs/latest.log
 *  - Atau jalankan server.jar langsung dari HP (jika server sedang mati)
 *  - Koneksi WebSocket dengan fallback otomatis ke HTTPS REST Polling
 *  - Tanpa npm install tambahan (cukup Node.js 22+)
 *
 * Cara menjalankan di folder server Minecraft Anda:
 *   node mc-bridge.mjs
 *
 * Variabel opsional:
 *   MINEDECK_URL        URL HTTP/HTTPS aplikasi MineDeck (gunakan URL publik/Published, BUKAN ais-dev-)
 *   MINEDECK_WS_URL     Override URL WebSocket /ws/agent
 *   MINEDECK_TOKEN      Token pairing dari tab Laptop
 *   MC_JAR              Nama file jar server (default: server.jar)
 *   MC_JAVA             Path binary java (default: java)
 *   MC_MIN_RAM          RAM minimum MB (default: 1024)
 *   MC_MAX_RAM          RAM maksimum MB (default: 4096)
 *   MC_SCREEN           Nama sesi GNU screen yang menjalankan Minecraft (opsional)
 *   MC_TMUX             Nama sesi tmux yang menjalankan Minecraft (opsional)
 *   MC_LOG_FILE         Path log relatif dari folder server (default: logs/latest.log)
 *   MC_RCON_HOST        Host RCON (default: 127.0.0.1)
 *   MC_RCON_PORT        Port RCON (default: baca dari server.properties atau 25575)
 *   MC_RCON_PASS        Password RCON (default: baca dari server.properties lokal)
 */

import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const SERVER_DIR = process.cwd();
const BASE_HTTP_URL = (process.env.MINEDECK_URL || ${safeHttp}).replace(/\\/+$/, '');
const WS_URL =
  process.env.MINEDECK_WS_URL ||
  BASE_HTTP_URL.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:') + '/ws/agent' ||
  ${safeWs};
const TOKEN = process.env.MINEDECK_TOKEN || ${safeToken};
const JAR_FILE = path.basename(process.env.MC_JAR || 'server.jar');
const JAVA_BIN = process.env.MC_JAVA || 'java';
const MIN_RAM = parseInt(process.env.MC_MIN_RAM || '2048', 10);
const MAX_RAM = parseInt(process.env.MC_MAX_RAM || '4096', 10);
const EXTRA_ARGS = (process.env.MC_EXTRA_ARGS || '').trim().split(/\\s+/).filter(Boolean);
const RAW_SCREEN = (process.env.MC_SCREEN || '').trim();
const SCREEN_SESSION = /^[a-zA-Z0-9_.-]{1,64}$/.test(RAW_SCREEN) ? RAW_SCREEN : '';
const TMUX_SESSION = (process.env.MC_TMUX || '').trim();
const LOG_REL_PATH = process.env.MC_LOG_FILE || path.join('logs', 'latest.log');
const LOG_PATH = path.resolve(SERVER_DIR, LOG_REL_PATH);

function readServerProperties() {
  const propPath = path.join(SERVER_DIR, 'server.properties');
  const map = {};
  if (!fs.existsSync(propPath)) return map;
  try {
    const content = fs.readFileSync(propPath, 'utf8');
    for (const raw of content.split(/\\r?\\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const idx = line.indexOf('=');
      if (idx <= 0) continue;
      map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  } catch {
    // ignore read error
  }
  return map;
}

const props = readServerProperties();
const MC_PORT = parseInt(process.env.MC_PORT || props['server-port'] || '25565', 10);
const RCON_ENABLED = props['enable-rcon'] === 'true' || Boolean(process.env.MC_RCON_PASS);
const RCON_HOST = process.env.MC_RCON_HOST || '127.0.0.1';
const RCON_PORT = parseInt(process.env.MC_RCON_PORT || props['rcon.port'] || '25575', 10);
const RCON_PASS = process.env.MC_RCON_PASS || props['rcon.password'] || '';

// --- Minimal Local RCON Client (127.0.0.1 only, password never leaves laptop) ---
function rconEncode(id, type, body) {
  const bodyBuf = Buffer.from(body, 'utf8');
  const len = 4 + 4 + bodyBuf.length + 2;
  const buf = Buffer.alloc(4 + len);
  buf.writeInt32LE(len, 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  bodyBuf.copy(buf, 12);
  buf.writeInt16LE(0, 12 + bodyBuf.length);
  return buf;
}

function execRcon(command, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: RCON_HOST, port: RCON_PORT });
    let buf = Buffer.alloc(0);
    let authed = false;
    let done = false;
    const timer = setTimeout(() => finish(new Error('RCON timeout')), timeoutMs);

    function finish(err, res) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(res || '');
    }

    socket.on('error', (err) => finish(err));
    socket.on('connect', () => socket.write(rconEncode(101, 3, RCON_PASS)));
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readInt32LE(0);
        if (len < 10 || len > 65536) return finish(new Error('Invalid RCON packet'));
        if (buf.length < 4 + len) break;
        const id = buf.readInt32LE(4);
        const type = buf.readInt32LE(8);
        const body = buf.subarray(12, 4 + len - 2).toString('utf8');
        buf = buf.subarray(4 + len);
        if (!authed && (type === 2 || id === -1 || id === 101)) {
          if (id === -1) return finish(new Error('Password RCON ditolak'));
          authed = true;
          socket.write(rconEncode(102, 2, command));
        } else if (authed && id === 102) {
          return finish(null, body);
        }
      }
    });
  });
}

function checkPortOpen(port, host = '127.0.0.1', timeoutMs = 800) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let settled = false;
    const finish = (open) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      resolve(open);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, host);
  });
}

function detectJavaVersion() {
  try {
    const out = execFileSync(JAVA_BIN, ['-version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return (out.split('\\n')[0] || 'Java terdeteksi').trim();
  } catch (err) {
    if (err && err.stderr) return (String(err.stderr).split('\\n')[0] || 'Java terdeteksi').trim();
    return 'Java tidak ditemukan di PATH';
  }
}

const JAVA_VERSION = detectJavaVersion();
let prevCpu = os.cpus();
let mcProc = null;
let serverStatus = 'offline';
let startedAt = null;
let transportMode = 'ws'; // 'ws' | 'http'
let ws = null;
let wsFailures = 0;
let httpPollActive = false;
let httpQueue = [];
let logOffset = 0;
let logTailInitialized = false;
let restartInProgress = false;

function escapeRegExp(s) {
  return s.replace(/[.*+?^$\{}()|[\\]\\\\]/g, '\\\\$&');
}

function isScreenActive(session) {
  if (!session) return false;
  let output = '';
  try {
    output = execFileSync('screen', ['-list'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    output = \`\${String(err?.stdout || '')}\\n\${String(err?.stderr || '')}\`;
  }
  const re = new RegExp('^\\\\s*\\\\d+\\\\.' + escapeRegExp(session) + '\\\\s', 'm');
  return re.test(output);
}

function sendScreenSafe(session, cmd) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'minedeck-scr-'));
  const tmpFile = path.join(tmpDir, 'cmd.txt');
  try {
    fs.writeFileSync(tmpFile, cmd + '\\n', { encoding: 'utf8', mode: 0o600 });
    execFileSync('screen', ['-S', session, '-p', '0', '-X', 'readbuf', tmpFile], { stdio: 'ignore' });
    execFileSync('screen', ['-S', session, '-p', '0', '-X', 'paste', '.'], { stdio: 'ignore' });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

const AGENT_INFO = {
  hostname: os.hostname(),
  platform: \`\${os.platform()} \${os.release()}\`,
  nodeVersion: process.version,
  javaVersion: JAVA_VERSION,
  serverJar: JAR_FILE,
};

function sampleCpuPercent() {
  const curr = os.cpus();
  let idleDelta = 0;
  let totalDelta = 0;
  for (let i = 0; i < curr.length; i++) {
    const p = prevCpu[i]?.times;
    const c = curr[i]?.times;
    if (!p || !c) continue;
    idleDelta += c.idle - p.idle;
    totalDelta += (c.user + c.nice + c.sys + c.idle + c.irq) - (p.user + p.nice + p.sys + p.idle + p.irq);
  }
  prevCpu = curr;
  if (totalDelta <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 1000) / 10));
}

function inferLogLevel(line) {
  if (/\\b(ERROR|FATAL|SEVERE|Exception)\\b/i.test(line)) return 'error';
  if (/\\bWARN(ING)?\\b/i.test(line)) return 'warn';
  if (/joined the game|left the game/i.test(line)) return 'join';
  if (/<[^>]+>\\s/.test(line)) return 'chat';
  return 'info';
}

function sendEvent(payload) {
  if (transportMode === 'ws' && ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
    return;
  }
  if (transportMode === 'http') {
    httpQueue.push(payload);
    if (httpQueue.length > 200) httpQueue = httpQueue.slice(-200);
  }
}

function emitLog(level, source, message) {
  const clean = String(message || '').replace(/\\r/g, '').trimEnd();
  if (!clean) return;
  console.log(\`[\${source}] \${clean}\`);
  sendEvent({ type: 'agent:log', level, source, message: clean });
}

function setStatus(next, lastError = null) {
  if (serverStatus === next && !lastError) return;
  serverStatus = next;
  if (next === 'online' && !startedAt) startedAt = Date.now();
  if (next === 'offline' || next === 'error') startedAt = null;
  sendEvent({
    type: 'agent:status',
    status: serverStatus,
    startedAt,
    uptimeSec: startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0,
    lastError,
  });
}

// --- Tail logs/latest.log for ALREADY-RUNNING Linux servers ---
function initLogTail() {
  if (logTailInitialized || !fs.existsSync(LOG_PATH)) return;
  try {
    const stat = fs.statSync(LOG_PATH);
    const readFrom = Math.max(0, stat.size - 16384);
    const fd = fs.openSync(LOG_PATH, 'r');
    const chunk = Buffer.alloc(stat.size - readFrom);
    fs.readSync(fd, chunk, 0, chunk.length, readFrom);
    fs.closeSync(fd);
    logOffset = stat.size;
    logTailInitialized = true;
    const lines = chunk.toString('utf8').split(/\\r?\\n/).filter(Boolean).slice(-40);
    for (const line of lines) {
      sendEvent({ type: 'agent:log', level: inferLogLevel(line), source: 'MC', message: line });
    }
  } catch {
    // ignore tail init error
  }
}

setInterval(() => {
  if (mcProc) return; // managed process already pipes stdout
  if (!fs.existsSync(LOG_PATH)) return;
  try {
    const stat = fs.statSync(LOG_PATH);
    if (stat.size < logOffset) logOffset = 0; // log rotated
    if (stat.size > logOffset) {
      const len = Math.min(stat.size - logOffset, 65536);
      const fd = fs.openSync(LOG_PATH, 'r');
      const chunk = Buffer.alloc(len);
      fs.readSync(fd, chunk, 0, len, logOffset);
      fs.closeSync(fd);
      logOffset += len;
      for (const line of chunk.toString('utf8').split(/\\r?\\n/)) {
        if (!line.trim()) continue;
        if (/Stopping server/i.test(line)) setStatus('stopping');
        if (/Done \\([0-9.]+s\\)! For help/i.test(line)) setStatus('online');
        sendEvent({ type: 'agent:log', level: inferLogLevel(line), source: 'MC', message: line });
      }
    }
  } catch {
    // ignore transient read error
  }
}, 1000);

// Detect already-running Minecraft server on port MC_PORT (default 25565)
async function syncRunningStatus() {
  if (mcProc) return;
  const isUp = await checkPortOpen(MC_PORT);
  if (isUp && serverStatus !== 'online') {
    setStatus('online');
    emitLog('system', 'Bridge', \`Terdeteksi server Minecraft sudah berjalan di port \${MC_PORT}.\`);
  } else if (!isUp && serverStatus === 'online') {
    setStatus('offline');
  }
}

// --- Command Execution (stdin -> screen -> tmux -> RCON) ---
async function executeMcCommand(cmd) {
  const clean = String(cmd || '').replace(/[\\x00-\\x1f\\x7f]/g, '').trim().replace(/^\\//, '');
  if (!clean) return;
  emitLog('command', 'Admin', \`/\${clean}\`);

  if (mcProc && mcProc.stdin.writable) {
    mcProc.stdin.write(clean + '\\n');
    return;
  }

  if (SCREEN_SESSION) {
    try {
      if (!isScreenActive(SCREEN_SESSION)) {
        emitLog('warn', 'Bridge', \`Sesi screen "\${SCREEN_SESSION}" sedang tidak aktif.\`);
        return;
      }
      sendScreenSafe(SCREEN_SESSION, clean);
      emitLog('system', 'Bridge', \`Perintah dikirim ke screen "\${SCREEN_SESSION}".\`);
      return;
    } catch (err) {
      emitLog('error', 'Bridge', \`Gagal mengirim ke screen "\${SCREEN_SESSION}": \${err.message}\`);
      return;
    }
  }

  if (TMUX_SESSION) {
    try {
      execFileSync('tmux', ['send-keys', '-t', TMUX_SESSION, clean, 'Enter'], { stdio: 'ignore' });
      emitLog('system', 'Bridge', \`Perintah dikirim ke tmux "\${TMUX_SESSION}".\`);
      return;
    } catch (err) {
      emitLog('error', 'Bridge', \`Gagal mengirim ke tmux "\${TMUX_SESSION}": \${err.message}\`);
      return;
    }
  }

  if (RCON_ENABLED && RCON_PASS) {
    try {
      const reply = await execRcon(clean);
      if (reply.trim()) emitLog('info', 'RCON', reply.trim());
      return;
    } catch (err) {
      emitLog('error', 'Bridge', \`Gagal RCON (\${RCON_HOST}:\${RCON_PORT}): \${err.message}\`);
      return;
    }
  }

  emitLog(
    'warn',
    'Bridge',
    'Server berjalan di luar bridge. Aktifkan enable-rcon=true di server.properties, atau jalankan dengan MC_SCREEN=nama / MC_TMUX=nama.'
  );
}

function startMinecraft() {
  if (mcProc) {
    emitLog('warn', 'Bridge', 'Server sudah dijalankan oleh bridge.');
    return;
  }
  checkPortOpen(MC_PORT).then((isUp) => {
    if (isUp || (SCREEN_SESSION && isScreenActive(SCREEN_SESSION))) {
      emitLog('warn', 'Bridge', \`Server sudah berjalan (port \${MC_PORT} atau sesi screen aktif).\`);
      if (isUp) setStatus('online');
      return;
    }
    const jarPath = path.resolve(SERVER_DIR, JAR_FILE);
    if (!jarPath.startsWith(SERVER_DIR + path.sep) || !fs.existsSync(jarPath)) {
      const msg = \`File \${JAR_FILE} tidak ditemukan di \${SERVER_DIR}\`;
      emitLog('error', 'Bridge', msg);
      setStatus('error', msg);
      return;
    }
    const args = [\`-Xms\${Math.max(256, MIN_RAM)}M\`, \`-Xmx\${Math.max(512, MAX_RAM)}M\`, ...EXTRA_ARGS, '-jar', jarPath, 'nogui'];

    if (SCREEN_SESSION) {
      try {
        execFileSync('screen', ['-dmS', SCREEN_SESSION, JAVA_BIN, ...args], { cwd: SERVER_DIR, stdio: 'ignore' });
        emitLog('system', 'Bridge', \`Server dimulai di screen "\${SCREEN_SESSION}": \${JAR_FILE}\`);
        setStatus('starting');
      } catch (err) {
        emitLog('error', 'Bridge', \`Gagal memulai screen "\${SCREEN_SESSION}": \${err.message}\`);
        setStatus('error', err.message);
      }
      return;
    }

    emitLog('system', 'Bridge', \`Menjalankan: \${JAVA_BIN} \${args.join(' ')}\`);
    setStatus('starting');
    mcProc = spawn(JAVA_BIN, args, { cwd: SERVER_DIR, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });

    mcProc.stdout.setEncoding('utf8');
    mcProc.stdout.on('data', (chunk) => {
      for (const line of chunk.split(/\\r?\\n/)) {
        if (!line.trim()) continue;
        if (/Done \\([0-9.]+s\\)! For help/i.test(line)) setStatus('online');
        if (/Stopping server/i.test(line)) setStatus('stopping');
        emitLog(inferLogLevel(line), 'MC', line);
      }
    });
    mcProc.stderr.setEncoding('utf8');
    mcProc.stderr.on('data', (chunk) => {
      for (const line of chunk.split(/\\r?\\n/)) {
        if (!line.trim()) continue;
        emitLog('error', 'MC-ERR', line);
      }
    });
    mcProc.on('error', (err) => {
      emitLog('error', 'Bridge', \`Gagal menjalankan Java: \${err.message}\`);
      mcProc = null;
      setStatus('error', err.message);
    });
    mcProc.on('exit', (code) => {
      emitLog('system', 'Bridge', \`Proses server berhenti (kode: \${code ?? 'null'}).\`);
      mcProc = null;
      setStatus(code === 0 || code === null ? 'offline' : 'error', code === 0 ? null : \`Exit code \${code}\`);
    });
  });
}

async function stopMinecraft(force = false) {
  if (!mcProc) {
    if (SCREEN_SESSION && isScreenActive(SCREEN_SESSION)) {
      if (force) {
        execFileSync('screen', ['-S', SCREEN_SESSION, '-X', 'quit'], { stdio: 'ignore' });
        emitLog('warn', 'Bridge', \`Sesi screen "\${SCREEN_SESSION}" dihentikan paksa.\`);
        setStatus('offline');
        return;
      }
      await executeMcCommand('stop');
      setStatus('stopping');
      return;
    }
    if (serverStatus === 'online') {
      await executeMcCommand('stop');
      setStatus('stopping');
    } else {
      setStatus('offline');
    }
    return;
  }
  if (force) {
    emitLog('warn', 'Bridge', 'Menghentikan proses server secara paksa...');
    mcProc.kill('SIGKILL');
    return;
  }
  emitLog('system', 'Bridge', 'Mengirim perintah stop...');
  setStatus('stopping');
  mcProc.stdin.write('stop\\n');
  setTimeout(() => {
    if (mcProc) mcProc.kill('SIGTERM');
  }, 15000);
}

async function handleServerMessage(msg) {
  if (msg.type === 'cmd:action') {
    if (msg.action === 'start') startMinecraft();
    else if (msg.action === 'stop') await stopMinecraft(false);
    else if (msg.action === 'kill') await stopMinecraft(true);
    else if (msg.action === 'save') await executeMcCommand('save-all');
    else if (msg.action === 'restart') {
      if (restartInProgress) return;
      restartInProgress = true;
      await stopMinecraft(false);
      const deadline = Date.now() + 60_000;
      const wait = setInterval(() => {
        void (async () => {
          const stillUp = Boolean(mcProc) || (SCREEN_SESSION && isScreenActive(SCREEN_SESSION)) || (await checkPortOpen(MC_PORT));
          if (!stillUp) {
            clearInterval(wait);
            restartInProgress = false;
            startMinecraft();
          } else if (Date.now() > deadline) {
            clearInterval(wait);
            restartInProgress = false;
            emitLog('warn', 'Bridge', 'Restart dibatalkan: server belum berhenti setelah 60 detik.');
          }
        })();
      }, 1000);
    }
  } else if (msg.type === 'cmd:exec') {
    await executeMcCommand(msg.command);
  }
}

// --- Connectivity Diagnostics ---
async function diagnoseEndpoint() {
  try {
    const res = await fetch(\`\${BASE_HTTP_URL}/api/agent/ping\`, {
      redirect: 'manual',
      headers: { Accept: 'application/json' },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location') || '';
      console.error('\\n[MineDeck] ✖ Endpoint menolak akses langsung (HTTP ' + res.status + ').');
      if (BASE_HTTP_URL.includes('ais-dev-')) {
        console.error('[MineDeck] URL "ais-dev-..." adalah URL PREVIEW PRIVAT AI Studio yang membutuhkan login browser Google.');
        console.error('[MineDeck] Solusi:');
        console.error('  1. Publish/Share aplikasi di AI Studio untuk mendapatkan URL publik (ais-pre-... / Cloud Run),');
        console.error('     lalu jalankan: MINEDECK_URL="https://URL-PUBLIK-ANDA" node mc-bridge.mjs');
        console.error('  2. Atau jalankan MineDeck langsung di laptop Linux Anda (http://IP-LAPTOP:3000).');
      } else if (loc) {
        console.error('[MineDeck] Diarahkan ke:', loc);
      }
      return false;
    }
    if (res.status === 404) {
      console.error(\`\\n[MineDeck] ✖ Endpoint /api/agent/ping mengembalikan HTTP 404.\`);
      if (BASE_HTTP_URL.includes('ais-pre-')) {
        console.error('[MineDeck] Aplikasi belum di-Publish di AI Studio, sehingga URL ais-pre-... belum aktif.');
      }
      return false;
    }
    if (res.status === 401 || res.status === 403) {
      console.error(\`\\n[MineDeck] ✖ Akses ditolak oleh proxy/server (HTTP \${res.status}). Periksa URL publik atau autentikasi Cloud Run.\`);
      return false;
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      console.error(\`\\n[MineDeck] ✖ Respon bukan JSON (HTTP \${res.status}, \${contentType}). Kemungkinan URL salah atau diblokir halaman login.\`);
      return false;
    }
    return true;
  } catch (err) {
    console.error(\`[MineDeck] Tidak bisa menjangkau \${BASE_HTTP_URL}: \${err.message}\`);
    return false;
  }
}

// --- Fallback Transport: HTTPS REST Polling ---
async function startHttpRelay() {
  if (httpPollActive) return;
  httpPollActive = true;
  transportMode = 'http';
  console.log(\`[MineDeck] Beralih ke mode HTTPS Relay: \${BASE_HTTP_URL}/api/agent/http ...\`);

  // Authenticate once
  try {
    const res = await fetch(\`\${BASE_HTTP_URL}/api/agent/http/auth\`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: \`Bearer \${TOKEN}\`,
      },
      body: JSON.stringify({ info: AGENT_INFO }),
    });
    if (!res.ok) {
      const txt = await res.text();
      console.error(\`[MineDeck] Autentikasi HTTPS gagal (HTTP \${res.status}): \${txt}\`);
      httpPollActive = false;
      setTimeout(connectWs, 5000);
      return;
    }
    console.log('[MineDeck] ✓ Terhubung via HTTPS Relay! Laptop siap dikontrol dari HP.');
    initLogTail();
    await syncRunningStatus();
    sendEvent({
      type: 'agent:status',
      status: serverStatus,
      startedAt,
      uptimeSec: startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0,
      lastError: null,
    });
  } catch (err) {
    console.error('[MineDeck] Gagal autentikasi HTTPS:', err.message);
    httpPollActive = false;
    setTimeout(connectWs, 5000);
    return;
  }

  while (httpPollActive && transportMode === 'http') {
    const batch = httpQueue.splice(0, 50);
    try {
      const res = await fetch(\`\${BASE_HTTP_URL}/api/agent/http/sync\`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: \`Bearer \${TOKEN}\`,
        },
        body: JSON.stringify({ events: batch }),
      });
      if (res.status === 401) {
        console.error('[MineDeck] Token pairing ditolak atau sudah dirotasi.');
        process.exit(1);
      }
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.commands)) {
          for (const cmd of data.commands) {
            await handleServerMessage(cmd);
          }
        }
      }
    } catch (err) {
      console.error('[MineDeck] Gangguan HTTPS Relay:', err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
}

// --- Primary Transport: WebSocket ---
async function connectWs() {
  if (typeof globalThis.WebSocket !== 'function') {
    console.log('[MineDeck] WebSocket bawaan tidak tersedia, memakai HTTPS Relay...');
    await startHttpRelay();
    return;
  }

  const reachable = await diagnoseEndpoint();
  if (!reachable) {
    console.log('[MineDeck] Mencoba ulang dalam 8 detik...');
    setTimeout(connectWs, 8000);
    return;
  }

  console.log(\`[MineDeck] Menghubungkan WebSocket ke \${WS_URL} ...\`);
  transportMode = 'ws';
  ws = new globalThis.WebSocket(WS_URL);
  let opened = false;

  ws.addEventListener('open', () => {
    opened = true;
    wsFailures = 0;
    ws.send(JSON.stringify({ type: 'agent:auth', token: TOKEN, info: AGENT_INFO }));
  });

  ws.addEventListener('message', async (event) => {
    let msg;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (msg.type === 'auth:ok') {
      console.log('[MineDeck] ✓ Autentikasi WebSocket berhasil! Server siap dipantau dari HP.');
      initLogTail();
      await syncRunningStatus();
      sendEvent({
        type: 'agent:status',
        status: serverStatus,
        startedAt,
        uptimeSec: startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0,
        lastError: null,
      });
    } else if (msg.type === 'auth:error') {
      console.error('[MineDeck] Token pairing ditolak:', msg.message);
      process.exit(1);
    } else {
      await handleServerMessage(msg);
    }
  });

  ws.addEventListener('close', () => {
    if (!opened) wsFailures += 1;
    if (wsFailures >= 2) {
      console.log('[MineDeck] WebSocket tidak dapat dibuka, otomatis beralih ke HTTPS Relay...');
      void startHttpRelay();
      return;
    }
    console.log('[MineDeck] Koneksi WebSocket terputus. Mencoba ulang dalam 4 detik...');
    setTimeout(connectWs, 4000);
  });

  ws.addEventListener('error', () => {
    // details printed on close/diagnose
  });
}

setInterval(() => {
  void syncRunningStatus();
  const totalMb = Math.round(os.totalmem() / 1024 / 1024);
  const freeMb = Math.round(os.freemem() / 1024 / 1024);
  sendEvent({
    type: 'agent:telemetry',
    cpu: sampleCpuPercent(),
    ramUsedMb: totalMb - freeMb,
    ramTotalMb: totalMb,
    tps: serverStatus === 'online' ? 20.0 : 0,
    players: 0,
    uptimeSec: startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0,
  });
}, 2000);

process.on('SIGINT', () => {
  console.log('\\n[MineDeck] Menutup bridge (server Minecraft yang sudah berjalan tetap aman).');
  if (mcProc) {
    mcProc.stdin.write('stop\\n');
    setTimeout(() => process.exit(0), 500);
  } else {
    process.exit(0);
  }
});

console.log('=== MineDeck Bridge ===');
console.log(\`Folder server : \${SERVER_DIR}\`);
console.log(\`Port MC       : \${MC_PORT}\`);
console.log(\`Log file      : \${fs.existsSync(LOG_PATH) ? LOG_REL_PATH : 'belum ada'}\`);
console.log(\`Kontrol cmd   : \${SCREEN_SESSION ? 'screen:' + SCREEN_SESSION : TMUX_SESSION ? 'tmux:' + TMUX_SESSION : RCON_ENABLED && RCON_PASS ? 'RCON ' + RCON_HOST + ':' + RCON_PORT : 'Managed JAR'}\`);
console.log(\`Target panel  : \${BASE_HTTP_URL}\`);
void connectWs();
`;
}
