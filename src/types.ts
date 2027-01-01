export type ServerMode = 'bridge' | 'local' | 'rcon' | 'sandbox';

export type ServerStatus = 'offline' | 'starting' | 'online' | 'stopping' | 'error';

export type LogLevel = 'info' | 'warn' | 'error' | 'command' | 'chat' | 'system' | 'join';

export interface LogEntry {
  id: string;
  ts: number;
  level: LogLevel;
  source: string;
  message: string;
}

export interface TelemetryPoint {
  ts: number;
  cpu: number; // 0-100 %
  ramUsedMb: number;
  ramTotalMb: number;
  tps: number; // 0-20
  players: number;
}

export type GameMode = 'survival' | 'creative' | 'adventure' | 'spectator';

export type Difficulty = 'peaceful' | 'easy' | 'normal' | 'hard';

export type WeatherType = 'clear' | 'rain' | 'thunder';

export interface PlayerInfo {
  name: string;
  gamemode: GameMode;
  isOp: boolean;
  pingMs: number;
  dimension: 'overworld' | 'nether' | 'end';
  joinedAt: number;
  x: number;
  y: number;
  z: number;
}

export interface AuditEntry {
  id: string;
  ts: number;
  action: string;
  detail: string;
  status: 'ok' | 'error';
  actor: string;
}

export interface WorldState {
  timeOfDay: number; // 0-23999
  weather: WeatherType;
  difficulty: Difficulty;
  keepInventory: boolean;
  pvp: boolean;
  whitelistEnabled: boolean;
  motd: string;
  version: string;
  maxPlayers: number;
  port: number;
}

export interface AgentInfo {
  connected: boolean;
  hostname: string;
  platform: string;
  nodeVersion: string;
  javaVersion: string;
  serverJar: string;
  lastHeartbeat: number | null;
}

export interface ServerConfig {
  mode: ServerMode;
  serverName: string;
  javaPath: string;
  jarFile: string;
  serverDir: string;
  minRamMb: number;
  maxRamMb: number;
  extraArgs: string;
  rconHost: string;
  rconPort: number;
  rconPasswordSet: boolean;
}

export type AlertCategory = 'offline' | 'cpu' | 'ram' | 'error' | 'event' | 'test';

export type AlertSeverity = 'critical' | 'warning' | 'info';

export interface ServerAlert {
  id: string;
  ts: number;
  category: AlertCategory;
  severity: AlertSeverity;
  title: string;
  body: string;
}

export interface AlertSettings {
  notifyOffline: boolean;
  notifyHighCpu: boolean;
  cpuThreshold: number;
  notifyHighRam: boolean;
  ramThreshold: number;
  notifyErrors: boolean;
  notifyPlayerEvents: boolean;
}

export interface PublicServerSnapshot {
  status: ServerStatus;
  mode: ServerMode;
  uptimeSec: number;
  startedAt: number | null;
  telemetry: TelemetryPoint;
  history: TelemetryPoint[];
  logs: LogEntry[];
  players: PlayerInfo[];
  whitelist: string[];
  banned: string[];
  audit: AuditEntry[];
  alerts: ServerAlert[];
  alertSettings: AlertSettings;
  world: WorldState;
  agent: AgentInfo;
  config: ServerConfig;
  lastError: string | null;
}

export type ServerAction = 'start' | 'stop' | 'restart' | 'kill' | 'save';

export interface AuthStateResponse {
  authState: 'setup_required' | 'login_required' | 'authenticated';
  envPasscodeActive: boolean;
  appUrl: string;
  wsClients: number;
}

export type WsClientMessage =
  | { type: 'auth'; token: string }
  | { type: 'action'; action: ServerAction }
  | { type: 'command'; command: string }
  | { type: 'ping' };

export type WsServerMessage =
  | { type: 'auth:ok'; snapshot: PublicServerSnapshot }
  | { type: 'auth:error'; message: string }
  | { type: 'snapshot'; snapshot: PublicServerSnapshot }
  | { type: 'status'; status: ServerStatus; uptimeSec: number; startedAt: number | null; lastError: string | null }
  | { type: 'log'; entry: LogEntry }
  | { type: 'telemetry'; point: TelemetryPoint; uptimeSec: number }
  | { type: 'players'; players: PlayerInfo[] }
  | { type: 'world'; world: WorldState }
  | { type: 'lists'; whitelist: string[]; banned: string[] }
  | { type: 'audit'; entry: AuditEntry }
  | { type: 'alert'; alert: ServerAlert }
  | { type: 'agent'; agent: AgentInfo }
  | { type: 'config'; config: ServerConfig }
  | { type: 'error'; message: string }
  | { type: 'pong' };
