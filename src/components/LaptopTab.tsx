import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  Download,
  Copy,
  Check,
  RefreshCw,
  Eye,
  EyeOff,
  Laptop,
  Server,
  Shield,
  Moon,
  Sun,
  LogOut,
  Terminal,
  AlertTriangle,
  Globe,
} from 'lucide-react';
import type { PublicServerSnapshot, ServerConfig, ServerMode } from '../types.ts';
import { formatTimeClock } from '../utils/format.ts';

type LinuxAttachMode = 'rcon' | 'screen' | 'tmux' | 'jar';

interface LaptopTabProps {
  snapshot: PublicServerSnapshot;
  envPasscodeActive: boolean;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onUpdateConfig: (patch: Partial<ServerConfig> & { rconPassword?: string }) => Promise<boolean>;
  onFetchAgentInfo: () => Promise<{
    baseUrl: string;
    wsEndpoint: string;
    isPrivateDevUrl: boolean;
    pairingToken: string;
    tokenFromEnv: boolean;
  } | null>;
  onRotateToken: () => Promise<string | null>;
  onDownloadBridge: (customBaseUrl?: string) => Promise<void>;
  onChangePasscode: (current: string, next: string) => Promise<string | null>;
  onLogout: () => Promise<void>;
}

export function LaptopTab({
  snapshot,
  envPasscodeActive,
  darkMode,
  onToggleDarkMode,
  onUpdateConfig,
  onFetchAgentInfo,
  onRotateToken,
  onDownloadBridge,
  onChangePasscode,
  onLogout,
}: LaptopTabProps) {
  const { config, agent } = snapshot;

  const [baseUrl, setBaseUrl] = useState('');
  const [customUrl, setCustomUrl] = useState('');
  const [isPrivateDevUrl, setIsPrivateDevUrl] = useState(false);
  const [wsEndpoint, setWsEndpoint] = useState('');
  const [pairingToken, setPairingToken] = useState('');
  const [tokenFromEnv, setTokenFromEnv] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [linuxMode, setLinuxMode] = useState<LinuxAttachMode>('screen');
  const [sessionName, setSessionName] = useState('mc');

  const [serverName, setServerName] = useState(config.serverName);
  const [jarFile, setJarFile] = useState(config.jarFile);
  const [javaPath, setJavaPath] = useState(config.javaPath);
  const [minRam, setMinRam] = useState(String(config.minRamMb));
  const [maxRam, setMaxRam] = useState(String(config.maxRamMb));
  const [rconHost, setRconHost] = useState(config.rconHost);
  const [rconPort, setRconPort] = useState(String(config.rconPort));
  const [rconPassword, setRconPassword] = useState('');

  const [currPin, setCurrPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinBusy, setPinBusy] = useState(false);

  useEffect(() => {
    void onFetchAgentInfo().then((info) => {
      if (info) {
        setBaseUrl(info.baseUrl);
        setCustomUrl((prev) => prev || info.baseUrl);
        setIsPrivateDevUrl(info.isPrivateDevUrl);
        setWsEndpoint(info.wsEndpoint);
        setPairingToken(info.pairingToken);
        setTokenFromEnv(info.tokenFromEnv);
      }
    });
  }, [onFetchAgentInfo]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault();
    await onUpdateConfig({
      serverName: serverName.trim() || config.serverName,
      jarFile: jarFile.trim() || 'server.jar',
      javaPath: javaPath.trim() || 'java',
      minRamMb: Number(minRam) || 1024,
      maxRamMb: Number(maxRam) || 4096,
      rconHost: rconHost.trim() || '127.0.0.1',
      rconPort: Number(rconPort) || 25575,
      ...(rconPassword.trim() ? { rconPassword: rconPassword.trim() } : {}),
    });
    setRconPassword('');
  };

  const handlePinChange = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (newPin.trim().length < 4) {
      setPinError('PIN baru minimal 4 karakter.');
      return;
    }
    setPinBusy(true);
    try {
      const err = await onChangePasscode(currPin, newPin);
      if (err) setPinError(err);
      else {
        setCurrPin('');
        setNewPin('');
      }
    } finally {
      setPinBusy(false);
    }
  };

  const modes: Array<{ id: ServerMode; title: string; desc: string }> = [
    {
      id: 'bridge',
      title: 'Bridge Laptop',
      desc: 'Rekomendasi utama. Kontrol laptop dari HP di mana saja tanpa port forwarding.',
    },
    {
      id: 'sandbox',
      title: 'Mode Uji Lokal',
      desc: 'Coba seluruh fitur terminal, tombol daya, dan perintah admin langsung di panel.',
    },
    {
      id: 'local',
      title: 'Host Lokal',
      desc: 'Gunakan jika aplikasi MineDeck ini dijalankan langsung di laptop Anda.',
    },
    {
      id: 'rcon',
      title: 'RCON Langsung',
      desc: 'Kirim perintah ke server Minecraft aktif melalui port RCON (TCP).',
    },
  ];

  const normalizedTargetUrl = (customUrl.trim() || baseUrl).replace(/\/+$/, '');
  const effectiveWsEndpoint = normalizedTargetUrl
    ? `${normalizedTargetUrl.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:')}/ws/agent`
    : wsEndpoint;
  const effectiveIsPrivateDev =
    normalizedTargetUrl.includes('ais-dev-') || (!customUrl.trim() && isPrivateDevUrl);

  const safeSession = sessionName.trim().replace(/[^\w.-]/g, '') || 'minecraft';
  const safeJar = (jarFile.trim() || 'server.jar').replace(/"/g, '');
  const safeMaxRam = Number(maxRam) || 4096;

  const urlPrefix = normalizedTargetUrl ? `MINEDECK_URL="${normalizedTargetUrl}" ` : '';
  const runCmd =
    linuxMode === 'screen'
      ? `${urlPrefix}MC_SCREEN="${safeSession}" node mc-bridge.mjs`
      : linuxMode === 'tmux'
        ? `${urlPrefix}MC_TMUX="${safeSession}" node mc-bridge.mjs`
        : linuxMode === 'jar'
          ? `${urlPrefix}MC_JAR="${safeJar}" MC_MAX_RAM=${safeMaxRam} node mc-bridge.mjs`
          : `${urlPrefix}node mc-bridge.mjs`;

  const linuxModes: Array<{ id: LinuxAttachMode; label: string }> = [
    { id: 'rcon', label: 'Auto / RCON' },
    { id: 'screen', label: 'GNU Screen' },
    { id: 'tmux', label: 'tmux' },
    { id: 'jar', label: 'Jalankan JAR' },
  ];

  return (
    <div className="space-y-6">
      {/* Mode Selector */}
      <section className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Mode Koneksi Server</h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Pilih cara MineDeck terhubung ke server Minecraft Anda.
        </p>

        <div className="mt-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {modes.map((m) => {
            const active = config.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => void onUpdateConfig({ mode: m.id })}
                className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-500/10 border-emerald-500/50 text-slate-900 dark:text-white'
                    : 'bg-slate-50 dark:bg-[#0B0F14] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="text-sm font-semibold">{m.title}</div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {m.desc}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Bridge Setup Card */}
      <section className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Laptop className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Penghubung Laptop (mc-bridge.mjs)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {agent.connected
                  ? `Terhubung ke ${agent.hostname} (${agent.platform}) · Update ${agent.lastHeartbeat ? formatTimeClock(agent.lastHeartbeat) : 'baru saja'}`
                  : 'Laptop belum terhubung. Unduh skrip bridge di bawah dan jalankan di folder server Minecraft.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onDownloadBridge(normalizedTargetUrl || undefined)}
            className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Unduh mc-bridge.mjs</span>
          </button>
        </div>

        {/* Private Preview URL Warning */}
        {effectiveIsPrivateDev && (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs leading-relaxed">
              <p className="font-semibold text-amber-800 dark:text-amber-200">
                URL preview privat terdeteksi (ais-dev-...)
              </p>
              <p className="text-amber-700/90 dark:text-amber-200/80">
                Alamat <code className="font-mono">ais-dev-...</code> dilindungi login browser (HTTP 302), dan <code className="font-mono">ais-pre-...</code> masih HTTP 404 sebelum aplikasi di-Publish. Untuk akses paling stabil dari HP via <strong>Tailscale</strong> atau <strong>Cloudflare Tunnel</strong>, jalankan MineDeck langsung di mesin Linux Anda (<code className="font-mono">MC_MODE=local MC_SCREEN=mc</code>), atau Publish aplikasi dulu lalu tempel URL publik di bawah.
              </p>
            </div>
          </div>
        )}

        {/* Custom Public URL Override */}
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800 space-y-2">
          <label
            htmlFor="minedeck-bridge-url"
            className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            <Globe className="w-3.5 h-3.5 text-emerald-500" />
            <span>URL Panel MineDeck (HTTP/HTTPS) untuk Bridge</span>
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="minedeck-bridge-url"
              type="url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://nama-app-anda.run.app"
              className="flex-1 h-11 px-3.5 rounded-xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100"
            />
            {baseUrl && customUrl !== baseUrl && (
              <button
                type="button"
                onClick={() => setCustomUrl(baseUrl)}
                className="h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                Reset URL
              </button>
            )}
          </div>
        </div>

        {/* Pairing Credentials */}
        <div className="grid md:grid-cols-2 gap-3">
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">Endpoint WebSocket</div>
            <div className="flex items-center gap-2">
              <code className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate flex-1">
                {effectiveWsEndpoint || 'Memuat...'}
              </code>
              <button
                type="button"
                onClick={() => void copyText('ws', effectiveWsEndpoint)}
                aria-label="Salin endpoint WebSocket"
                className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                {copiedKey === 'ws' ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
            <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">Token Pairing Rahasia</div>
            <div className="flex items-center gap-1">
              <code className="text-xs font-mono text-slate-800 dark:text-slate-200 truncate flex-1">
                {showToken ? pairingToken : '•'.repeat(24)}
              </code>
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? 'Sembunyikan token' : 'Tampilkan token'}
                className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => void copyText('token', pairingToken)}
                aria-label="Salin token pairing"
                className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
              >
                {copiedKey === 'token' ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
              </button>
              {!tokenFromEnv && (
                <button
                  type="button"
                  onClick={() => {
                    void onRotateToken().then((next) => {
                      if (next) setPairingToken(next);
                    });
                  }}
                  aria-label="Buat token baru"
                  title="Putar ulang token"
                  className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Step-by-step Setup Guide for Linux */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
          <div>
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Cara Menghubungkan Server Linux (Termasuk yang Sudah Berjalan)
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Pilih cara menjalankan server Minecraft Anda saat ini. Jika WebSocket terblokir jaringan, skrip otomatis beralih ke relay HTTPS.
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {linuxModes.map((lm) => {
              const active = linuxMode === lm.id;
              return (
                <button
                  key={lm.id}
                  type="button"
                  onClick={() => setLinuxMode(lm.id)}
                  className={`h-11 px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-emerald-500/12 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-50 dark:bg-[#0B0F14] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {lm.label}
                </button>
              );
            })}
          </div>

          {(linuxMode === 'screen' || linuxMode === 'tmux') && (
            <div className="max-w-xs">
              <label
                htmlFor="linux-session-name"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                Nama sesi {linuxMode === 'screen' ? 'GNU Screen' : 'tmux'}
              </label>
              <input
                id="linux-session-name"
                type="text"
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder="minecraft"
                className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <ol className="space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed list-decimal list-inside">
            <li>
              Pastikan <span className="font-medium text-slate-800 dark:text-slate-200">Node.js 22+</span> terpasang di Linux dan letakkan <span className="font-mono text-slate-800 dark:text-slate-200">mc-bridge.mjs</span> di folder server Minecraft Anda.
            </li>
            {linuxMode === 'rcon' && (
              <li>
                Skrip otomatis membaca <span className="font-mono text-slate-800 dark:text-slate-200">logs/latest.log</span> dan port <span className="font-mono text-slate-800 dark:text-slate-200">server.properties</span> secara lokal tanpa restart. Untuk mengirim perintah admin via RCON, pastikan <span className="font-mono">enable-rcon=true</span> dan <span className="font-mono">rcon.password</span> terisi (kata sandi tidak pernah dikirim ke internet).
              </li>
            )}
            {linuxMode === 'screen' && (
              <li>
                Perintah dari HP diteruskan aman ke sesi <span className="font-mono text-slate-800 dark:text-slate-200">screen</span> tanpa mematikan server. Cek nama sesi dengan <span className="font-mono">screen -ls</span>.
              </li>
            )}
            {linuxMode === 'tmux' && (
              <li>
                Perintah dari HP diteruskan aman ke sesi <span className="font-mono text-slate-800 dark:text-slate-200">tmux</span> tanpa mematikan server. Cek nama sesi dengan <span className="font-mono">tmux ls</span>.
              </li>
            )}
            {linuxMode === 'jar' && (
              <li>
                Gunakan mode ini jika server sedang mati dan ingin dijalankan langsung dari HP (pastikan <span className="font-mono">eula=true</span> di <span className="font-mono">eula.txt</span>).
              </li>
            )}
            <li>Jalankan perintah berikut di dalam folder server Minecraft Anda:</li>
          </ol>

          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Terminal className="w-4 h-4 text-emerald-400 shrink-0" />
              <code className="font-mono text-xs text-slate-200 truncate">{runCmd}</code>
            </div>
            <button
              type="button"
              onClick={() => void copyText('cmd', runCmd)}
              className="h-9 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-100 shrink-0 cursor-pointer whitespace-nowrap"
            >
              {copiedKey === 'cmd' ? 'Tersalin' : 'Salin'}
            </button>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Menekan <code className="font-mono">Ctrl+C</code> pada skrip bridge tidak akan menghentikan server Minecraft Linux yang sudah berjalan sebelumnya.
          </p>
        </div>

        {agent.connected && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-500 dark:text-slate-400">
            <span>Host: {agent.hostname}</span>
            <span>Node: {agent.nodeVersion || '—'}</span>
            <span>Java: {agent.javaVersion || '—'}</span>
            <span>JAR: {agent.serverJar}</span>
          </div>
        )}
      </section>

      {/* Server & RCON Configuration */}
      <form
        onSubmit={handleSaveConfig}
        className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <Server className="w-4 h-4 text-emerald-500" />
          <h2>Pengaturan Server & RCON</h2>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Nama Tampilan Server
            </label>
            <input
              type="text"
              value={serverName}
              onChange={(e) => setServerName(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              File JAR Server
            </label>
            <input
              type="text"
              value={jarFile}
              onChange={(e) => setJarFile(e.target.value)}
              placeholder="server.jar"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Path Java
            </label>
            <input
              type="text"
              value={javaPath}
              onChange={(e) => setJavaPath(e.target.value)}
              placeholder="java"
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              RAM Minimum (MB)
            </label>
            <input
              type="number"
              min={256}
              max={32768}
              value={minRam}
              onChange={(e) => setMinRam(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              RAM Maksimum (MB)
            </label>
            <input
              type="number"
              min={512}
              max={65536}
              value={maxRam}
              onChange={(e) => setMaxRam(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Host RCON
              </label>
              <input
                type="text"
                value={rconHost}
                onChange={(e) => setRconHost(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Port
              </label>
              <input
                type="number"
                value={rconPort}
                onChange={(e) => setRconPort(e.target.value)}
                className="w-full h-11 px-2.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="flex-1 max-w-sm">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Kata Sandi RCON {config.rconPasswordSet ? '(Sudah disimpan)' : '(Opsional)'}
            </label>
            <input
              type="password"
              value={rconPassword}
              onChange={(e) => setRconPassword(e.target.value)}
              placeholder={config.rconPasswordSet ? '••••••••' : 'Isi jika menggunakan mode RCON'}
              className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="h-11 px-5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
          >
            Simpan Pengaturan
          </button>
        </div>
      </form>

      {/* Appearance & Security */}
      <section className="grid md:grid-cols-2 gap-4 sm:gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Shield className="w-4 h-4 text-emerald-500" />
            <h2>Keamanan Sesi Admin</h2>
          </div>

          {!envPasscodeActive ? (
            <form onSubmit={handlePinChange} className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-2.5">
                <input
                  type="password"
                  value={currPin}
                  onChange={(e) => setCurrPin(e.target.value)}
                  placeholder="PIN saat ini"
                  className="h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
                <input
                  type="password"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder="PIN baru"
                  className="h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>
              {pinError && <p className="text-xs text-red-500">{pinError}</p>}
              <button
                type="submit"
                disabled={pinBusy || !currPin || !newPin}
                className="h-10 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {pinBusy ? 'Menyimpan...' : 'Ubah PIN Admin'}
              </button>
            </form>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              PIN admin saat ini dikelola melalui environment variable <code className="font-mono">ADMIN_PASSCODE</code> di Settings → Secrets.
            </p>
          )}
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Tampilan</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {darkMode ? 'Tema Gelap aktif (nyaman untuk layar HP)' : 'Tema Terang aktif'}
              </p>
            </div>
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="h-11 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
              <span>{darkMode ? 'Mode Terang' : 'Mode Gelap'}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="w-full h-11 rounded-xl border border-red-500/30 bg-red-500/8 hover:bg-red-500/15 text-red-600 dark:text-red-400 text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Kunci & Keluar Sesi</span>
          </button>
        </div>
      </section>
    </div>
  );
}
