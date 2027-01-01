import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AgentInfo,
  AlertCategory,
  AlertSeverity,
  AlertSettings,
  AuditEntry,
  Difficulty,
  GameMode,
  LogEntry,
  LogLevel,
  PlayerInfo,
  PublicServerSnapshot,
  ServerAction,
  ServerAlert,
  ServerConfig,
  ServerMode,
  ServerStatus,
  TelemetryPoint,
  WeatherType,
  WorldState,
  WsServerMessage,
} from '../src/types.ts';
import { sendRconCommand } from './rcon.ts';
import {
  checkTcpPortOpen,
  expandHomeDir,
  isScreenSessionActive,
  killScreenSession,
  readServerProperties,
  sanitizeScreenSession,
  sendScreenCommand,
  startScreenServer,
} from './screenHelper.ts';

const MAX_LOGS = 300;
const MAX_HISTORY = 36;
const MAX_AUDIT = 60;
const MAX_ALERTS = 40;
const ALERT_COOLDOWN_MS = 60_000;

const ALLOWED_LOCAL_ROOT = process.env.MC_SERVER_DIR
  ? path.resolve(expandHomeDir(process.env.MC_SERVER_DIR))
  : process.cwd();

const ENV_SCREEN_SESSION = sanitizeScreenSession(process.env.MC_SCREEN);
const LOCAL_PROPS = readServerProperties(ALLOWED_LOCAL_ROOT);
const ENV_MC_PORT = Number.parseInt(process.env.MC_PORT || LOCAL_PROPS['server-port'] || '25565', 10) || 25565;
const ENV_MIN_RAM = Math.max(256, Number.parseInt(process.env.MC_MIN_RAM || '2048', 10) || 2048);
const ENV_MAX_RAM = Math.max(ENV_MIN_RAM, Number.parseInt(process.env.MC_MAX_RAM || '4096', 10) || 4096);
const ENV_DEFAULT_MODE: ServerMode = (() => {
  const raw = (process.env.MC_MODE || '').trim().toLowerCase();
  if (raw === 'local' || raw === 'bridge' || raw === 'rcon' || raw === 'sandbox') return raw;
  if (ENV_SCREEN_SESSION) return 'local';
  return 'sandbox';
})();

export interface AgentRelay {
  send: (payload: Record<string, unknown>) => void;
  isConnected: () => boolean;
}

export class MinecraftManager {
  private status: ServerStatus = 'offline';
  private startedAt: number | null = null;
  private lastError: string | null = null;
  private logs: LogEntry[] = [];
  private history: TelemetryPoint[] = [];
  private audit: AuditEntry[] = [];
  private alerts: ServerAlert[] = [];
  private alertCooldowns = new Map<AlertCategory, number>();
  private alertSettings: AlertSettings = {
    notifyOffline: true,
    notifyHighCpu: true,
    cpuThreshold: 85,
    notifyHighRam: true,
    ramThreshold: 85,
    notifyErrors: true,
    notifyPlayerEvents: false,
  };
  private players: PlayerInfo[] = [];
  private whitelist: string[] = ['BimaCraft', 'RakaPlayz', 'SitiBuilder'];
  private banned: string[] = [];
  private world: WorldState = {
    timeOfDay: 1000,
    weather: 'clear',
    difficulty: 'normal',
    keepInventory: true,
    pvp: true,
    whitelistEnabled: false,
    motd: LOCAL_PROPS.motd || 'Server Minecraft Linux',
    version: process.env.MC_SERVER_JAR?.includes('fabric') ? 'Fabric 1.21.1' : 'Minecraft Server',
    maxPlayers: Number.parseInt(LOCAL_PROPS['max-players'] || '10', 10) || 10,
    port: ENV_MC_PORT,
  };
  private agent: AgentInfo = {
    connected: false,
    hostname: '',
    platform: '',
    nodeVersion: '',
    javaVersion: '',
    serverJar: '',
    lastHeartbeat: null,
  };
  private config: ServerConfig = {
    mode: ENV_DEFAULT_MODE,
    serverName: (process.env.MC_SERVER_NAME || '').trim() || (ENV_SCREEN_SESSION ? `Screen · ${ENV_SCREEN_SESSION}` : 'Survival Rumah'),
    javaPath: (process.env.MC_JAVA || '').trim() || 'java',
    jarFile: process.env.MC_SERVER_JAR || 'server.jar',
    serverDir: ALLOWED_LOCAL_ROOT,
    minRamMb: ENV_MIN_RAM,
    maxRamMb: ENV_MAX_RAM,
    extraArgs: (process.env.MC_EXTRA_ARGS || '').replace(/[\r\n\0]/g, '').slice(0, 240),
    rconHost: process.env.MC_RCON_HOST || '127.0.0.1',
    rconPort: Number.parseInt(process.env.MC_RCON_PORT || LOCAL_PROPS['rcon.port'] || '25575', 10) || 25575,
    rconPasswordSet: Boolean(process.env.MC_RCON_PASS || LOCAL_PROPS['rcon.password']),
  };
  private rconPassword = process.env.MC_RCON_PASS || LOCAL_PROPS['rcon.password'] || '';
  private screenSession = ENV_SCREEN_SESSION;
  private localLogOffset = 0;
  private localLogInitialized = false;
  private localWatchTimer: NodeJS.Timeout | null = null;
  private localRestartTimer: NodeJS.Timeout | null = null;
  private localRestartInProgress = false;

  private localProc: ChildProcessWithoutNullStreams | null = null;
  private agentRelay: AgentRelay | null = null;
  private broadcastFn: (msg: WsServerMessage) => void;
  private onAlertFn: ((alert: ServerAlert) => void) | null = null;
  private prevCpu = os.cpus();
  private telemetryTimer: NodeJS.Timeout;
  private pendingBootTimer: NodeJS.Timeout | null = null;
  private lastTelemetry: TelemetryPoint;
  private sandboxPlayersSeed = [
    { name: 'BimaCraft', isOp: true, gamemode: 'survival' as GameMode, dimension: 'overworld' as const, x: 142, y: 68, z: -210 },
    { name: 'RakaPlayz', isOp: false, gamemode: 'survival' as GameMode, dimension: 'nether' as const, x: 18, y: 54, z: -42 },
  ];

  constructor(broadcastFn: (msg: WsServerMessage) => void, onAlertFn?: (alert: ServerAlert) => void) {
    this.broadcastFn = broadcastFn;
    this.onAlertFn = onAlertFn ?? null;
    this.lastTelemetry = this.sampleSystemTelemetry();
    this.history.push(this.lastTelemetry);

    if (this.config.mode === 'local' && this.screenSession) {
      this.pushLog(
        'system',
        'MineDeck',
        `Mode Host Lokal (screen "${this.screenSession}") aktif · folder ${ALLOWED_LOCAL_ROOT}.`
      );
      this.startLocalScreenWatcher();
    } else {
      this.pushLog(
        'system',
        'MineDeck',
        'Panel kontrol siap. Anda dapat mencoba kontrol langsung di Mode Uji Lokal atau menghubungkan server Linux di tab Laptop.'
      );
    }

    this.telemetryTimer = setInterval(() => {
      this.tickTelemetry();
    }, 2000);
  }

  public dispose(): void {
    clearInterval(this.telemetryTimer);
    if (this.pendingBootTimer) clearTimeout(this.pendingBootTimer);
    if (this.localWatchTimer) clearInterval(this.localWatchTimer);
    if (this.localRestartTimer) clearInterval(this.localRestartTimer);
    // Intentionally leave detached GNU Screen sessions running on panel shutdown.
    if (this.localProc) {
      this.localProc.kill('SIGTERM');
      this.localProc = null;
    }
  }

  public setAgentRelay(relay: AgentRelay | null): void {
    this.agentRelay = relay;
  }

  public onAgentConnected(info: Partial<AgentInfo>): void {
    this.agent = {
      connected: true,
      hostname: String(info.hostname || 'Laptop'),
      platform: String(info.platform || 'Unknown'),
      nodeVersion: String(info.nodeVersion || ''),
      javaVersion: String(info.javaVersion || ''),
      serverJar: String(info.serverJar || 'server.jar'),
      lastHeartbeat: Date.now(),
    };
    this.pushLog('system', 'Bridge', `Laptop terhubung: ${this.agent.hostname} (${this.agent.platform}).`);
    this.broadcastFn({ type: 'agent', agent: this.agent });

    if (this.config.mode !== 'bridge') {
      this.config.mode = 'bridge';
      this.broadcastFn({ type: 'config', config: this.config });
    }
  }

  public onAgentDisconnected(): void {
    if (!this.agent.connected) return;
    const prevHost = this.agent.hostname || 'Laptop';
    this.agent = { ...this.agent, connected: false, lastHeartbeat: Date.now() };
    this.pushLog('warn', 'Bridge', `Koneksi laptop ${prevHost} terputus.`);
    this.broadcastFn({ type: 'agent', agent: this.agent });
    if (this.config.mode === 'bridge') {
      this.setStatus('offline', 'Koneksi laptop terputus.');
      this.emitAlert(
        'offline',
        'critical',
        'Laptop Terputus',
        `Koneksi bridge ke ${prevHost} terputus. Periksa laptop atau jaringan Anda.`
      );
    }
  }

  public onAgentStatus(status: ServerStatus, startedAt: number | null, lastError: string | null): void {
    this.agent.lastHeartbeat = Date.now();
    this.startedAt = startedAt;
    this.setStatus(status, lastError);
  }

  public onAgentLog(level: LogLevel, source: string, message: string): void {
    this.agent.lastHeartbeat = Date.now();
    this.pushLog(level, source, message);
    this.parsePlayerEvents(message);
  }

  public onAgentTelemetry(point: Omit<TelemetryPoint, 'ts'>, uptimeSec: number): void {
    this.agent.lastHeartbeat = Date.now();
    const next: TelemetryPoint = {
      ts: Date.now(),
      cpu: Math.max(0, Math.min(100, Number(point.cpu) || 0)),
      ramUsedMb: Math.max(0, Number(point.ramUsedMb) || 0),
      ramTotalMb: Math.max(1, Number(point.ramTotalMb) || 1024),
      tps: Math.max(0, Math.min(20, Number(point.tps) || 0)),
      players: this.players.length > 0 ? this.players.length : Math.max(0, Number(point.players) || 0),
    };
    this.lastTelemetry = next;
    this.pushHistory(next);
    this.broadcastFn({ type: 'telemetry', point: next, uptimeSec });
    this.evaluateTelemetryAlerts(next);
  }

  public getSnapshot(): PublicServerSnapshot {
    return {
      status: this.status,
      mode: this.config.mode,
      uptimeSec: this.getUptimeSec(),
      startedAt: this.startedAt,
      telemetry: this.lastTelemetry,
      history: this.history,
      logs: this.logs,
      players: this.players,
      whitelist: this.whitelist,
      banned: this.banned,
      audit: this.audit,
      alerts: this.alerts,
      alertSettings: this.alertSettings,
      world: this.world,
      agent: this.agent,
      config: this.config,
      lastError: this.lastError,
    };
  }

  public updateAlertSettings(patch: Partial<AlertSettings>): AlertSettings {
    const clampThreshold = (v: unknown, fallback: number): number => {
      const n = Number(v);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(50, Math.min(99, Math.round(n)));
    };
    this.alertSettings = {
      notifyOffline: typeof patch.notifyOffline === 'boolean' ? patch.notifyOffline : this.alertSettings.notifyOffline,
      notifyHighCpu: typeof patch.notifyHighCpu === 'boolean' ? patch.notifyHighCpu : this.alertSettings.notifyHighCpu,
      cpuThreshold: patch.cpuThreshold !== undefined ? clampThreshold(patch.cpuThreshold, this.alertSettings.cpuThreshold) : this.alertSettings.cpuThreshold,
      notifyHighRam: typeof patch.notifyHighRam === 'boolean' ? patch.notifyHighRam : this.alertSettings.notifyHighRam,
      ramThreshold: patch.ramThreshold !== undefined ? clampThreshold(patch.ramThreshold, this.alertSettings.ramThreshold) : this.alertSettings.ramThreshold,
      notifyErrors: typeof patch.notifyErrors === 'boolean' ? patch.notifyErrors : this.alertSettings.notifyErrors,
      notifyPlayerEvents: typeof patch.notifyPlayerEvents === 'boolean' ? patch.notifyPlayerEvents : this.alertSettings.notifyPlayerEvents,
    };
    return this.alertSettings;
  }

  public triggerTestAlert(): ServerAlert {
    return this.emitAlert(
      'test',
      'info',
      `Uji Notifikasi · ${this.config.serverName}`,
      'Notifikasi real-time MineDeck aktif dan siap memperingatkan Anda di handphone.',
      true
    )!;
  }

  public updateConfig(patch: Partial<ServerConfig> & { rconPassword?: string }, actor: string): ServerConfig {
    const allowedModes: ServerMode[] = ['bridge', 'local', 'rcon', 'sandbox'];
    if (patch.mode && allowedModes.includes(patch.mode)) {
      if (this.config.mode !== patch.mode) {
        if (this.status !== 'offline' && this.config.mode === 'sandbox') {
          this.stopSandboxServer(actor);
        }
        this.config.mode = patch.mode;
        this.lastError = null;
        if (patch.mode === 'local' && this.screenSession) {
          this.startLocalScreenWatcher();
        }
        this.pushLog('system', 'MineDeck', `Mode koneksi diubah ke: ${modeLabel(patch.mode)}.`);
        this.pushAudit('Ubah Mode', modeLabel(patch.mode), 'ok', actor);
      }
    }

    if (typeof patch.serverName === 'string' && patch.serverName.trim()) {
      this.config.serverName = patch.serverName.trim().slice(0, 48);
    }
    if (typeof patch.javaPath === 'string' && patch.javaPath.trim()) {
      this.config.javaPath = patch.javaPath.trim().slice(0, 128);
    }
    if (typeof patch.jarFile === 'string' && patch.jarFile.trim()) {
      this.config.jarFile = path.basename(patch.jarFile.trim()).slice(0, 96);
    }
    if (typeof patch.minRamMb === 'number' && Number.isFinite(patch.minRamMb)) {
      this.config.minRamMb = Math.max(256, Math.min(32768, Math.round(patch.minRamMb)));
    }
    if (typeof patch.maxRamMb === 'number' && Number.isFinite(patch.maxRamMb)) {
      this.config.maxRamMb = Math.max(this.config.minRamMb, Math.min(65536, Math.round(patch.maxRamMb)));
    }
    if (typeof patch.extraArgs === 'string') {
      this.config.extraArgs = patch.extraArgs.replace(/[\r\n\0]/g, '').slice(0, 240);
    }
    if (typeof patch.rconHost === 'string' && patch.rconHost.trim()) {
      this.config.rconHost = patch.rconHost.trim().slice(0, 120);
    }
    if (typeof patch.rconPort === 'number' && Number.isInteger(patch.rconPort) && patch.rconPort >= 1 && patch.rconPort <= 65535) {
      this.config.rconPort = patch.rconPort;
    }
    if (typeof patch.rconPassword === 'string' && patch.rconPassword.length > 0) {
      this.rconPassword = patch.rconPassword.slice(0, 128);
      this.config.rconPasswordSet = true;
    }

    this.broadcastFn({ type: 'config', config: this.config });
    this.broadcastFn({
      type: 'status',
      status: this.status,
      uptimeSec: this.getUptimeSec(),
      startedAt: this.startedAt,
      lastError: this.lastError,
    });
    return this.config;
  }

  public async performAction(action: ServerAction, actor: string): Promise<void> {
    if (this.config.mode === 'bridge') {
      if (!this.agentRelay?.isConnected()) {
        const msg = 'Laptop bridge belum terhubung. Jalankan mc-bridge.mjs di laptop terlebih dahulu.';
        this.pushLog('warn', 'Bridge', msg);
        this.pushAudit(`Aksi: ${action}`, msg, 'error', actor);
        throw new Error(msg);
      }
      this.agentRelay.send({ type: 'cmd:action', action });
      this.pushLog('system', 'Admin', `Mengirim perintah daya "${action}" ke laptop ${this.agent.hostname}.`);
      this.pushAudit(`Daya: ${action}`, `Dikirim ke ${this.agent.hostname}`, 'ok', actor);
      return;
    }

    if (this.config.mode === 'rcon') {
      if (action === 'stop' || action === 'restart') {
        await this.executeCommand('stop', actor);
      } else if (action === 'save') {
        await this.executeCommand('save-all', actor);
      } else {
        throw new Error('Mode RCON tidak dapat menyalakan proses server yang mati. Gunakan Mode Bridge Laptop atau Host Lokal.');
      }
      return;
    }

    if (this.config.mode === 'local') {
      if (this.screenSession) {
        if (action === 'start') await this.startLocalScreen(actor);
        else if (action === 'stop') await this.stopLocalScreen(false, actor);
        else if (action === 'kill') await this.stopLocalScreen(true, actor);
        else if (action === 'save') await this.executeCommand('save-all', actor);
        else if (action === 'restart') await this.restartLocalScreen(actor);
        return;
      }
      if (action === 'start') this.startLocalProcess(actor);
      else if (action === 'stop') this.stopLocalProcess(false, actor);
      else if (action === 'kill') this.stopLocalProcess(true, actor);
      else if (action === 'save') await this.executeCommand('save-all', actor);
      else if (action === 'restart') {
        this.stopLocalProcess(false, actor);
        setTimeout(() => {
          if (!this.localProc) this.startLocalProcess(actor);
        }, 2500);
      }
      return;
    }

    // sandbox mode (real backend server-side state machine)
    if (action === 'start') this.startSandboxServer(actor);
    else if (action === 'stop') this.stopSandboxServer(actor);
    else if (action === 'kill') {
      if (this.pendingBootTimer) clearTimeout(this.pendingBootTimer);
      this.players = [];
      this.startedAt = null;
      this.setStatus('offline', null);
      this.pushLog('warn', 'Server', 'Proses server uji dihentikan paksa.');
      this.pushAudit('Hentikan Paksa', 'Mode Uji Lokal', 'ok', actor);
      this.broadcastFn({ type: 'players', players: this.players });
    } else if (action === 'save') {
      await this.executeCommand('save-all', actor);
    } else if (action === 'restart') {
      this.stopSandboxServer(actor);
      this.pendingBootTimer = setTimeout(() => {
        this.startSandboxServer(actor);
      }, 1100);
    }
  }

  public async executeCommand(rawCommand: string, actor: string): Promise<string> {
    const clean = rawCommand.replace(/[\r\n\0]/g, '').trim().replace(/^\//, '').slice(0, 256);
    if (!clean) throw new Error('Perintah tidak boleh kosong.');

    if (this.config.mode === 'bridge') {
      if (!this.agentRelay?.isConnected()) {
        throw new Error('Laptop bridge belum terhubung.');
      }
      this.agentRelay.send({ type: 'cmd:exec', command: clean });
      this.pushAudit('Command', `/${clean}`, 'ok', actor);
      return 'Perintah dikirim ke laptop.';
    }

    if (this.config.mode === 'rcon') {
      if (!this.rconPassword) {
        throw new Error('Kata sandi RCON belum diatur di tab Laptop.');
      }
      this.pushLog('command', actor, `/${clean}`);
      const response = await sendRconCommand(
        {
          host: this.config.rconHost,
          port: this.config.rconPort,
          password: this.rconPassword,
        },
        clean
      );
      if (response.trim()) {
        this.pushLog('info', 'RCON', response.trim());
      }
      this.pushAudit('RCON', `/${clean}`, 'ok', actor);
      return response || 'OK';
    }

    if (this.config.mode === 'local') {
      if (this.screenSession) {
        if (!isScreenSessionActive(this.screenSession)) {
          throw new Error(`Sesi screen "${this.screenSession}" belum aktif.`);
        }
        sendScreenCommand(this.screenSession, clean);
        this.pushLog('command', actor, `/${clean}`);
        this.pushAudit('Command', `/${clean}`, 'ok', actor);
        return `Perintah dikirim ke screen "${this.screenSession}".`;
      }
      if (!this.localProc || !this.localProc.stdin.writable) {
        throw new Error('Proses server lokal sedang mati.');
      }
      this.pushLog('command', actor, `/${clean}`);
      this.localProc.stdin.write(`${clean}\n`);
      this.pushAudit('Command', `/${clean}`, 'ok', actor);
      return 'Perintah dikirim ke konsol lokal.';
    }

    return this.executeSandboxCommand(clean, actor);
  }

  private startLocalProcess(actor: string): void {
    if (this.localProc) {
      throw new Error('Proses server lokal sudah berjalan.');
    }
    const baseDir = ALLOWED_LOCAL_ROOT;
    const jarPath = path.resolve(baseDir, path.basename(this.config.jarFile));
    if (!jarPath.startsWith(baseDir + path.sep) || !fs.existsSync(jarPath)) {
      const msg = `File ${this.config.jarFile} tidak ditemukan di folder host (${baseDir}). Untuk mengontrol laptop dari jarak jauh, gunakan Mode Bridge Laptop.`;
      this.pushLog('error', 'Host', msg);
      this.setStatus('error', msg);
      this.pushAudit('Start Lokal', msg, 'error', actor);
      throw new Error(msg);
    }

    const extra = this.config.extraArgs.split(/\s+/).filter(Boolean);
    const args = [`-Xms${this.config.minRamMb}M`, `-Xmx${this.config.maxRamMb}M`, ...extra, '-jar', jarPath, 'nogui'];

    this.pushLog('system', 'Host', `Menjalankan proses Java: ${this.config.javaPath} ${args.join(' ')}`);
    this.setStatus('starting', null);
    this.pushAudit('Start Lokal', this.config.jarFile, 'ok', actor);

    const proc = spawn(this.config.javaPath, args, {
      cwd: baseDir,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.localProc = proc;

    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (/Done \([0-9.]+s\)! For help, type "help"/i.test(line)) {
          this.startedAt = Date.now();
          this.setStatus('online', null);
        }
        this.pushLog(inferLevel(line), 'MC', line);
        this.parsePlayerEvents(line);
      }
    });

    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk: string) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.pushLog('error', 'MC-ERR', line);
      }
    });

    proc.on('error', (err) => {
      this.pushLog('error', 'Host', `Gagal menjalankan Java: ${err.message}`);
      this.localProc = null;
      this.setStatus('error', err.message);
    });

    proc.on('exit', (code) => {
      this.pushLog('system', 'Host', `Proses server selesai (kode: ${code ?? 'null'}).`);
      this.localProc = null;
      this.startedAt = null;
      this.setStatus(code === 0 || code === null ? 'offline' : 'error', code === 0 ? null : `Exit code ${code}`);
    });
  }

  private startLocalScreenWatcher(): void {
    if (this.localWatchTimer || !this.screenSession) return;
    this.pollLocalLog();
    void this.syncLocalScreenStatus();
    this.localWatchTimer = setInterval(() => {
      if (this.config.mode !== 'local' || !this.screenSession) return;
      this.pollLocalLog();
      void this.syncLocalScreenStatus();
    }, 1000);
  }

  private pollLocalLog(): void {
    const logPath = path.join(ALLOWED_LOCAL_ROOT, 'logs', 'latest.log');
    if (!fs.existsSync(logPath)) return;
    try {
      const stat = fs.statSync(logPath);
      if (!this.localLogInitialized) {
        const readFrom = Math.max(0, stat.size - 16384);
        const fd = fs.openSync(logPath, 'r');
        const chunk = Buffer.alloc(stat.size - readFrom);
        fs.readSync(fd, chunk, 0, chunk.length, readFrom);
        fs.closeSync(fd);
        this.localLogOffset = stat.size;
        this.localLogInitialized = true;
        const lines = chunk.toString('utf8').split(/\r?\n/).filter(Boolean).slice(-40);
        for (const line of lines) {
          this.pushLog(inferLevel(line), 'MC', line);
          this.parsePlayerEvents(line);
        }
        return;
      }

      if (stat.size < this.localLogOffset) {
        this.localLogOffset = 0; // log rotated
      }
      if (stat.size > this.localLogOffset) {
        const len = Math.min(stat.size - this.localLogOffset, 65536);
        const fd = fs.openSync(logPath, 'r');
        const chunk = Buffer.alloc(len);
        fs.readSync(fd, chunk, 0, len, this.localLogOffset);
        fs.closeSync(fd);
        this.localLogOffset += len;
        for (const line of chunk.toString('utf8').split(/\r?\n/)) {
          if (!line.trim()) continue;
          if (/Stopping server/i.test(line)) this.setStatus('stopping', null);
          if (/Done \([0-9.]+s\)! For help/i.test(line)) {
            this.startedAt = Date.now();
            this.setStatus('online', null);
          }
          this.pushLog(inferLevel(line), 'MC', line);
          this.parsePlayerEvents(line);
        }
      }
    } catch {
      // ignore transient log read errors
    }
  }

  private async syncLocalScreenStatus(): Promise<void> {
    if (!this.screenSession) return;
    const screenUp = isScreenSessionActive(this.screenSession);
    const portUp = await checkTcpPortOpen(this.world.port);
    if (portUp) {
      if (this.status !== 'online') {
        if (!this.startedAt) this.startedAt = Date.now();
        this.setStatus('online', null);
      }
    } else if (screenUp) {
      if (this.status !== 'starting' && this.status !== 'stopping') {
        this.setStatus('starting', null);
      }
    } else if (this.status !== 'offline' && this.status !== 'error') {
      this.startedAt = null;
      this.players = [];
      this.setStatus('offline', null);
      this.broadcastFn({ type: 'players', players: this.players });
    }
  }

  private async startLocalScreen(actor: string): Promise<void> {
    if (!this.screenSession) return;
    this.startLocalScreenWatcher();
    if (isScreenSessionActive(this.screenSession) || (await checkTcpPortOpen(this.world.port))) {
      throw new Error(`Server sudah berjalan di sesi screen "${this.screenSession}".`);
    }
    const baseDir = ALLOWED_LOCAL_ROOT;
    const jarPath = path.resolve(baseDir, path.basename(this.config.jarFile));
    if (!jarPath.startsWith(baseDir + path.sep) || !fs.existsSync(jarPath)) {
      const msg = `File ${this.config.jarFile} tidak ditemukan di ${baseDir}.`;
      this.pushLog('error', 'Host', msg);
      this.setStatus('error', msg);
      this.pushAudit('Start Screen', msg, 'error', actor);
      throw new Error(msg);
    }

    const extra = this.config.extraArgs.split(/\s+/).filter(Boolean);
    startScreenServer({
      sessionName: this.screenSession,
      serverDir: baseDir,
      javaBin: this.config.javaPath,
      minRamMb: this.config.minRamMb,
      maxRamMb: this.config.maxRamMb,
      extraArgs: extra,
      jarPath,
    });
    this.setStatus('starting', null);
    this.pushLog('system', 'Host', `Menjalankan server di screen "${this.screenSession}" (${this.config.jarFile}).`);
    this.pushAudit('Start Screen', `${this.screenSession} · ${this.config.jarFile}`, 'ok', actor);
  }

  private async stopLocalScreen(force: boolean, actor: string): Promise<void> {
    if (!this.screenSession) return;
    if (!isScreenSessionActive(this.screenSession)) {
      this.startedAt = null;
      this.setStatus('offline', null);
      return;
    }
    if (force) {
      killScreenSession(this.screenSession);
      this.startedAt = null;
      this.setStatus('offline', null);
      this.pushLog('warn', 'Host', `Sesi screen "${this.screenSession}" dihentikan paksa.`);
      this.pushAudit('Kill Screen', this.screenSession, 'ok', actor);
      return;
    }
    this.setStatus('stopping', null);
    sendScreenCommand(this.screenSession, 'stop');
    this.pushLog('system', 'Host', `Mengirim perintah stop ke screen "${this.screenSession}".`);
    this.pushAudit('Stop Screen', this.screenSession, 'ok', actor);
  }

  private async restartLocalScreen(actor: string): Promise<void> {
    if (!this.screenSession || this.localRestartInProgress) return;
    this.localRestartInProgress = true;
    await this.stopLocalScreen(false, actor);
    const deadline = Date.now() + 60_000;
    if (this.localRestartTimer) clearInterval(this.localRestartTimer);
    this.localRestartTimer = setInterval(() => {
      void (async () => {
        const up = isScreenSessionActive(this.screenSession) || (await checkTcpPortOpen(this.world.port));
        if (!up) {
          if (this.localRestartTimer) {
            clearInterval(this.localRestartTimer);
            this.localRestartTimer = null;
          }
          this.localRestartInProgress = false;
          try {
            await this.startLocalScreen(actor);
          } catch (err) {
            this.pushLog('error', 'Host', err instanceof Error ? err.message : 'Gagal restart screen.');
          }
        } else if (Date.now() > deadline) {
          if (this.localRestartTimer) {
            clearInterval(this.localRestartTimer);
            this.localRestartTimer = null;
          }
          this.localRestartInProgress = false;
          this.pushLog('warn', 'Host', 'Restart dibatalkan: server belum berhenti setelah 60 detik.');
        }
      })();
    }, 1000);
  }

  private stopLocalProcess(force: boolean, actor: string): void {
    if (!this.localProc) {
      this.setStatus('offline', null);
      return;
    }
    this.pushAudit(force ? 'Kill Lokal' : 'Stop Lokal', this.config.jarFile, 'ok', actor);
    if (force) {
      this.localProc.kill('SIGKILL');
      return;
    }
    this.setStatus('stopping', null);
    this.localProc.stdin.write('stop\n');
  }

  private startSandboxServer(actor: string): void {
    if (this.status === 'online' || this.status === 'starting') return;
    if (this.pendingBootTimer) clearTimeout(this.pendingBootTimer);

    this.setStatus('starting', null);
    this.pushAudit('Nyalakan Server', 'Mode Uji Lokal', 'ok', actor);
    this.pushLog('system', 'Server', `[Mode Uji] Memulai ${this.world.version} dengan RAM ${this.config.maxRamMb} MB...`);
    this.pushLog('info', 'Server', `Memuat properti server · port ${this.world.port} · difficulty=${this.world.difficulty}`);

    this.pendingBootTimer = setTimeout(() => {
      this.startedAt = Date.now();
      this.setStatus('online', null);
      this.pushLog('info', 'Server', 'Done (1.24s)! For help, type "help"');

      this.players = this.sandboxPlayersSeed.map((p) => ({
        ...p,
        pingMs: 18 + Math.floor(Math.random() * 24),
        joinedAt: Date.now(),
      }));
      for (const p of this.players) {
        this.pushLog('join', 'Server', `${p.name} joined the game`);
      }
      this.broadcastFn({ type: 'players', players: this.players });
      if (this.alertSettings.notifyPlayerEvents && this.players.length > 0) {
        this.emitAlert(
          'event',
          'info',
          `Pemain Bergabung · ${this.config.serverName}`,
          `${this.players.map((p) => p.name).join(', ')} masuk ke server.`
        );
      }
    }, 1200);
  }

  private stopSandboxServer(actor: string): void {
    if (this.status === 'offline') return;
    if (this.pendingBootTimer) clearTimeout(this.pendingBootTimer);
    this.setStatus('stopping', null);
    this.pushAudit('Matikan Server', 'Mode Uji Lokal', 'ok', actor);
    this.pushLog('info', 'Server', 'Stopping server');
    this.pushLog('info', 'Server', 'Saving players & worlds...');

    this.pendingBootTimer = setTimeout(() => {
      this.players = [];
      this.startedAt = null;
      this.setStatus('offline', null);
      this.pushLog('system', 'Server', 'Server uji berhenti dengan aman.');
      this.broadcastFn({ type: 'players', players: this.players });
    }, 700);
  }

  private executeSandboxCommand(clean: string, actor: string): string {
    this.pushLog('command', actor, `/${clean}`);
    this.pushAudit('Command', `/${clean}`, 'ok', actor);

    if (this.status !== 'online') {
      const msg = 'Server sedang mati. Nyalakan server terlebih dahulu untuk menjalankan perintah.';
      this.pushLog('warn', 'Server', msg);
      return msg;
    }

    const parts = clean.split(/\s+/);
    const root = parts[0].toLowerCase();
    const args = parts.slice(1);
    let reply = '';

    if (root === 'help') {
      reply = 'Perintah tersedia: list, say <pesan>, time set <day|noon|sunset|night>, weather <clear|rain|thunder>, difficulty <peaceful|easy|normal|hard>, gamemode <mode> <pemain>, op <pemain>, deop <pemain>, kick <pemain>, ban <pemain>, pardon <pemain>, whitelist <on|off|add|remove> [pemain], gamerule <keepInventory|pvp> <true|false>, save-all, tp <pemain> <x> <y> <z>, msg <pemain> <pesan>, stop';
    } else if (root === 'list') {
      const names = this.players.map((p) => p.name).join(', ');
      reply = `There are ${this.players.length} of a max of ${this.world.maxPlayers} players online${names ? `: ${names}` : ''}`;
    } else if (root === 'say') {
      const message = args.join(' ');
      reply = `[Server] ${message}`;
      this.pushLog('chat', 'Server', message);
      return reply;
    } else if (root === 'save-all') {
      reply = 'Saved the game';
    } else if (root === 'stop') {
      this.stopSandboxServer(actor);
      return 'Mematikan server...';
    } else if (root === 'time' && args[0]?.toLowerCase() === 'set') {
      const map: Record<string, number> = { day: 1000, noon: 6000, sunset: 12500, night: 14000, midnight: 18000 };
      const val = args[1]?.toLowerCase() || 'day';
      this.world = { ...this.world, timeOfDay: map[val] ?? (Number(val) || 1000) };
      this.broadcastFn({ type: 'world', world: this.world });
      reply = `Set the time to ${this.world.timeOfDay}`;
    } else if (root === 'weather') {
      const w = (args[0]?.toLowerCase() || 'clear') as WeatherType;
      if (w === 'clear' || w === 'rain' || w === 'thunder') {
        this.world = { ...this.world, weather: w };
        this.broadcastFn({ type: 'world', world: this.world });
        reply = `Set the weather to ${w}`;
      } else {
        reply = 'Pilihan cuaca: clear, rain, thunder';
      }
    } else if (root === 'difficulty') {
      const d = (args[0]?.toLowerCase() || 'normal') as Difficulty;
      if (d === 'peaceful' || d === 'easy' || d === 'normal' || d === 'hard') {
        this.world = { ...this.world, difficulty: d };
        this.broadcastFn({ type: 'world', world: this.world });
        reply = `The difficulty has been set to ${d}`;
      } else {
        reply = 'Pilihan kesulitan: peaceful, easy, normal, hard';
      }
    } else if (root === 'gamerule' && args.length >= 2) {
      const rule = args[0];
      const boolVal = args[1].toLowerCase() === 'true';
      if (rule === 'keepInventory') {
        this.world = { ...this.world, keepInventory: boolVal };
        this.broadcastFn({ type: 'world', world: this.world });
        reply = `Gamerule keepInventory is now set to: ${boolVal}`;
      } else if (rule === 'pvp') {
        this.world = { ...this.world, pvp: boolVal };
        this.broadcastFn({ type: 'world', world: this.world });
        reply = `Gamerule pvp is now set to: ${boolVal}`;
      } else {
        reply = `Gamerule ${rule} updated to ${args[1]}`;
      }
    } else if (root === 'gamemode' && args.length >= 1) {
      const mode = args[0].toLowerCase() as GameMode;
      const target = args[1] || this.players[0]?.name;
      if (target && ['survival', 'creative', 'adventure', 'spectator'].includes(mode)) {
        this.players = this.players.map((p) => (p.name.toLowerCase() === target.toLowerCase() ? { ...p, gamemode: mode } : p));
        this.broadcastFn({ type: 'players', players: this.players });
        reply = `Set ${target}'s game mode to ${mode}`;
      } else {
        reply = 'Format: gamemode <survival|creative|adventure|spectator> <pemain>';
      }
    } else if (root === 'op' && args[0]) {
      this.players = this.players.map((p) => (p.name.toLowerCase() === args[0].toLowerCase() ? { ...p, isOp: true } : p));
      this.broadcastFn({ type: 'players', players: this.players });
      reply = `Made ${args[0]} a server operator`;
    } else if (root === 'deop' && args[0]) {
      this.players = this.players.map((p) => (p.name.toLowerCase() === args[0].toLowerCase() ? { ...p, isOp: false } : p));
      this.broadcastFn({ type: 'players', players: this.players });
      reply = `Made ${args[0]} no longer a server operator`;
    } else if (root === 'kick' && args[0]) {
      const name = args[0];
      const reason = args.slice(1).join(' ') || 'Dikeluarkan oleh admin';
      this.players = this.players.filter((p) => p.name.toLowerCase() !== name.toLowerCase());
      this.broadcastFn({ type: 'players', players: this.players });
      reply = `Kicked ${name}: ${reason}`;
    } else if (root === 'ban' && args[0]) {
      const name = args[0];
      if (!this.banned.includes(name)) this.banned = [...this.banned, name];
      this.players = this.players.filter((p) => p.name.toLowerCase() !== name.toLowerCase());
      this.broadcastFn({ type: 'players', players: this.players });
      this.broadcastFn({ type: 'lists', whitelist: this.whitelist, banned: this.banned });
      reply = `Banned ${name}: Diblokir oleh admin`;
    } else if (root === 'pardon' && args[0]) {
      const name = args[0];
      this.banned = this.banned.filter((n) => n.toLowerCase() !== name.toLowerCase());
      this.broadcastFn({ type: 'lists', whitelist: this.whitelist, banned: this.banned });
      reply = `Unbanned ${name}`;
    } else if (root === 'whitelist' && args[0]) {
      const sub = args[0].toLowerCase();
      if (sub === 'on') {
        this.world = { ...this.world, whitelistEnabled: true };
        this.broadcastFn({ type: 'world', world: this.world });
        reply = 'Whitelist is now turned on';
      } else if (sub === 'off') {
        this.world = { ...this.world, whitelistEnabled: false };
        this.broadcastFn({ type: 'world', world: this.world });
        reply = 'Whitelist is now turned off';
      } else if (sub === 'add' && args[1]) {
        if (!this.whitelist.includes(args[1])) this.whitelist = [...this.whitelist, args[1]];
        this.broadcastFn({ type: 'lists', whitelist: this.whitelist, banned: this.banned });
        reply = `Added ${args[1]} to the whitelist`;
      } else if (sub === 'remove' && args[1]) {
        this.whitelist = this.whitelist.filter((n) => n.toLowerCase() !== args[1].toLowerCase());
        this.broadcastFn({ type: 'lists', whitelist: this.whitelist, banned: this.banned });
        reply = `Removed ${args[1]} from the whitelist`;
      } else {
        reply = `Whitelist (${this.world.whitelistEnabled ? 'aktif' : 'mati'}): ${this.whitelist.join(', ')}`;
      }
    } else if (root === 'tp' && args.length >= 4) {
      const name = args[0];
      const [x, y, z] = args.slice(1, 4).map((n) => Number(n) || 0);
      this.players = this.players.map((p) => (p.name.toLowerCase() === name.toLowerCase() ? { ...p, x, y, z } : p));
      this.broadcastFn({ type: 'players', players: this.players });
      reply = `Teleported ${name} to ${x}, ${y}, ${z}`;
    } else if ((root === 'msg' || root === 'tell') && args.length >= 2) {
      const target = args[0];
      const message = args.slice(1).join(' ');
      reply = `You whisper to ${target}: ${message}`;
      this.pushLog('chat', `Admin -> ${target}`, message);
      return reply;
    } else if (root === 'give' && args.length >= 2) {
      reply = `Gave ${args[2] || '1'} [${args[1]}] to ${args[0]}`;
    } else {
      reply = `Dijalankan di Mode Uji: /${clean}`;
    }

    this.pushLog('info', 'Server', reply);
    return reply;
  }

  private setStatus(next: ServerStatus, lastError: string | null): void {
    const prev = this.status;
    this.status = next;
    this.lastError = lastError;
    this.broadcastFn({
      type: 'status',
      status: this.status,
      uptimeSec: this.getUptimeSec(),
      startedAt: this.startedAt,
      lastError: this.lastError,
    });

    if (prev !== next) {
      if ((prev === 'online' || prev === 'starting' || prev === 'stopping') && next === 'offline' && this.alertSettings.notifyOffline) {
        this.emitAlert(
          'offline',
          'critical',
          `Server Mati · ${this.config.serverName}`,
          lastError || 'Server Minecraft telah berhenti atau mati.'
        );
      } else if (next === 'error' && this.alertSettings.notifyOffline) {
        this.emitAlert(
          'error',
          'critical',
          `Gangguan Server · ${this.config.serverName}`,
          lastError || 'Terjadi kesalahan serius pada proses server Minecraft.'
        );
      }
    }
  }

  private getUptimeSec(): number {
    return this.startedAt ? Math.max(0, Math.floor((Date.now() - this.startedAt) / 1000)) : 0;
  }

  private parsePlayerEvents(line: string): void {
    const joinMatch = line.match(/:\s+([A-Za-z0-9_]{3,16})\s+joined the game/);
    if (joinMatch) {
      const name = joinMatch[1];
      if (!this.players.some((p) => p.name === name)) {
        this.players = [
          ...this.players,
          { name, gamemode: 'survival', isOp: false, pingMs: 25, dimension: 'overworld', joinedAt: Date.now(), x: 0, y: 64, z: 0 },
        ];
        this.broadcastFn({ type: 'players', players: this.players });
        if (this.alertSettings.notifyPlayerEvents) {
          this.emitAlert('event', 'info', `${name} Bergabung`, `Pemain ${name} masuk ke ${this.config.serverName}.`);
        }
      }
      return;
    }
    const leaveMatch = line.match(/:\s+([A-Za-z0-9_]{3,16})\s+left the game/);
    if (leaveMatch) {
      const name = leaveMatch[1];
      this.players = this.players.filter((p) => p.name !== name);
      this.broadcastFn({ type: 'players', players: this.players });
      if (this.alertSettings.notifyPlayerEvents) {
        this.emitAlert('event', 'info', `${name} Keluar`, `Pemain ${name} meninggalkan ${this.config.serverName}.`);
      }
    }
  }

  private sampleSystemTelemetry(): TelemetryPoint {
    const curr = os.cpus();
    let idleDelta = 0;
    let totalDelta = 0;
    for (let i = 0; i < curr.length; i++) {
      const p = this.prevCpu[i]?.times;
      const c = curr[i]?.times;
      if (!p || !c) continue;
      const pTotal = p.user + p.nice + p.sys + p.idle + p.irq;
      const cTotal = c.user + c.nice + c.sys + c.idle + c.irq;
      idleDelta += c.idle - p.idle;
      totalDelta += cTotal - pTotal;
    }
    this.prevCpu = curr;
    const cpu = totalDelta > 0 ? Math.max(0, Math.min(100, Math.round((1 - idleDelta / totalDelta) * 1000) / 10)) : 0;
    const totalMb = Math.round(os.totalmem() / 1024 / 1024);
    const freeMb = Math.round(os.freemem() / 1024 / 1024);

    return {
      ts: Date.now(),
      cpu,
      ramUsedMb: Math.max(0, totalMb - freeMb),
      ramTotalMb: totalMb,
      tps: this.status === 'online' ? 20.0 : 0,
      players: this.players.length,
    };
  }

  private tickTelemetry(): void {
    // In bridge mode telemetry comes from the connected laptop agent.
    if (this.config.mode === 'bridge' && this.agentRelay?.isConnected()) return;

    const point = this.sampleSystemTelemetry();
    if (this.config.mode === 'sandbox' && this.status === 'online') {
      this.world = { ...this.world, timeOfDay: (this.world.timeOfDay + 20) % 24000 };
    }
    this.lastTelemetry = point;
    this.pushHistory(point);
    this.broadcastFn({ type: 'telemetry', point, uptimeSec: this.getUptimeSec() });
    this.evaluateTelemetryAlerts(point);
  }

  private evaluateTelemetryAlerts(point: TelemetryPoint): void {
    if (this.status !== 'online') return;
    if (this.alertSettings.notifyHighCpu && point.cpu >= this.alertSettings.cpuThreshold) {
      this.emitAlert(
        'cpu',
        'warning',
        `CPU Tinggi (${point.cpu.toFixed(1)}%)`,
        `Beban CPU melewati ambang ${this.alertSettings.cpuThreshold}% di ${this.config.serverName}.`
      );
    }
    const ramPct = Math.round((point.ramUsedMb / Math.max(point.ramTotalMb, 1)) * 100);
    if (this.alertSettings.notifyHighRam && ramPct >= this.alertSettings.ramThreshold) {
      this.emitAlert(
        'ram',
        'warning',
        `RAM Tinggi (${ramPct}%)`,
        `Penggunaan RAM mencapai ${ramPct}% (batas ${this.alertSettings.ramThreshold}%) di ${this.config.serverName}.`
      );
    }
  }

  private emitAlert(
    category: AlertCategory,
    severity: AlertSeverity,
    title: string,
    body: string,
    bypassCooldown = false
  ): ServerAlert | null {
    const now = Date.now();
    if (!bypassCooldown) {
      const last = this.alertCooldowns.get(category) ?? 0;
      if (now - last < ALERT_COOLDOWN_MS) return null;
      this.alertCooldowns.set(category, now);
    }

    const alert: ServerAlert = {
      id: crypto.randomUUID(),
      ts: now,
      category,
      severity,
      title: title.slice(0, 120),
      body: body.slice(0, 400),
    };
    this.alerts = [alert, ...this.alerts.slice(0, MAX_ALERTS - 1)];
    this.broadcastFn({ type: 'alert', alert });
    if (this.onAlertFn) {
      this.onAlertFn(alert);
    }
    return alert;
  }

  private pushHistory(point: TelemetryPoint): void {
    this.history = [...this.history.slice(-(MAX_HISTORY - 1)), point];
  }

  private pushLog(level: LogLevel, source: string, message: string): void {
    const entry: LogEntry = {
      id: crypto.randomUUID(),
      ts: Date.now(),
      level,
      source,
      message,
    };
    this.logs = [...this.logs.slice(-(MAX_LOGS - 1)), entry];
    this.broadcastFn({ type: 'log', entry });

    if (level === 'error' && this.alertSettings.notifyErrors && source !== 'MineDeck') {
      this.emitAlert(
        'error',
        'critical',
        `Error Server · ${source}`,
        message.slice(0, 220)
      );
    }
  }

  private pushAudit(action: string, detail: string, status: 'ok' | 'error', actor: string): void {
    const entry: AuditEntry = {
      id: crypto.randomUUID(),
      ts: Date.now(),
      action,
      detail,
      status,
      actor,
    };
    this.audit = [entry, ...this.audit.slice(0, MAX_AUDIT - 1)];
    this.broadcastFn({ type: 'audit', entry });
  }
}

function inferLevel(line: string): LogLevel {
  if (/\b(ERROR|FATAL|SEVERE|Exception)\b/i.test(line)) return 'error';
  if (/\bWARN(ING)?\b/i.test(line)) return 'warn';
  if (/joined the game|left the game/i.test(line)) return 'join';
  if (/<[^>]+>\s/.test(line)) return 'chat';
  return 'info';
}

function modeLabel(mode: ServerMode): string {
  if (mode === 'bridge') return 'Bridge Laptop';
  if (mode === 'local') return 'Host Lokal';
  if (mode === 'rcon') return 'RCON Langsung';
  return 'Mode Uji Lokal';
}
