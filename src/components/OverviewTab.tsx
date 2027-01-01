import { useState } from 'react';
import {
  Play,
  Square,
  RotateCw,
  Save,
  Terminal,
  ArrowUpRight,
  Skull,
  Laptop,
  AlertCircle,
} from 'lucide-react';
import type { PublicServerSnapshot, ServerAction } from '../types.ts';
import {
  formatMcTime,
  formatRamGb,
  formatTimeClock,
  formatUptime,
  getDifficultyLabel,
  getModeLabel,
  getStatusLabel,
  getWeatherLabel,
} from '../utils/format.ts';
import { Sparkline } from './Sparkline.tsx';
import { ConfirmSheet } from './ConfirmSheet.tsx';

const HERO_IMAGE = '/src/assets/images/hero_minecraft_server_1798786494851.jpg';

interface OverviewTabProps {
  snapshot: PublicServerSnapshot;
  wsConnected: boolean;
  onAction: (action: ServerAction) => Promise<boolean>;
  onOpenTerminal: () => void;
  onOpenLaptop: () => void;
  onOpenPlayers: () => void;
}

export function OverviewTab({
  snapshot,
  wsConnected,
  onAction,
  onOpenTerminal,
  onOpenLaptop,
  onOpenPlayers,
}: OverviewTabProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const [pendingAction, setPendingAction] = useState<null | {
    action: ServerAction;
    title: string;
    description: string;
    label: string;
    danger: boolean;
  }>(null);
  const [busyAction, setBusyAction] = useState<ServerAction | null>(null);

  const { status, telemetry, history, world, config, agent, uptimeSec, logs, players, lastError } =
    snapshot;

  const isOnline = status === 'online';
  const isOffline = status === 'offline' || status === 'error';
  const isTransitioning = status === 'starting' || status === 'stopping';

  const statusTone =
    status === 'online'
      ? 'text-emerald-400'
      : status === 'starting' || status === 'stopping'
        ? 'text-amber-400'
        : status === 'error'
          ? 'text-red-400'
          : 'text-slate-300';

  const statusDot =
    status === 'online'
      ? 'bg-emerald-400'
      : status === 'starting' || status === 'stopping'
        ? 'bg-amber-400'
        : status === 'error'
          ? 'bg-red-400'
          : 'bg-slate-400';

  const ramPct = Math.min(100, Math.round((telemetry.ramUsedMb / Math.max(telemetry.ramTotalMb, 1)) * 100));
  const recentLogs = logs.slice(-5).reverse();

  const triggerAction = async (action: ServerAction) => {
    setBusyAction(action);
    try {
      await onAction(action);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Hero Server Control Card */}
      <section className="relative overflow-hidden rounded-2xl bg-slate-950 border border-slate-200 dark:border-slate-800">
        {!imgFailed && (
          <img
            src={HERO_IMAGE}
            alt="Latar belakang server Minecraft"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(95deg, rgba(11,15,20,0.92) 0%, rgba(11,15,20,0.78) 55%, rgba(11,15,20,0.58) 100%)',
          }}
        />

        <div className="relative z-10 p-5 sm:p-7 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} aria-hidden="true" />
              <span className={`font-semibold ${statusTone}`}>{getStatusLabel(status)}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{getModeLabel(config.mode)}</span>
              <span aria-hidden="true">·</span>
              <span>{wsConnected ? 'Live' : 'Menghubungkan...'}</span>
            </div>

            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-white [text-wrap:balance]">
              {config.serverName}
            </h1>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums text-slate-300">
              <span>{world.version}</span>
              <span aria-hidden="true">·</span>
              <span>Port {world.port}</span>
              <span aria-hidden="true">·</span>
              <span>Uptime {isOnline ? formatUptime(uptimeSec) : '0m'}</span>
            </div>

            {lastError && (
              <div className="mt-3 flex items-start gap-2 text-xs text-red-300 max-w-xl">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{lastError}</span>
              </div>
            )}
          </div>

          {/* Primary Power Controls */}
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 shrink-0">
            {isOffline ? (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void triggerAction('start')}
                className="col-span-2 sm:col-span-1 h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.98] disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Nyalakan Server</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busyAction !== null || isTransitioning}
                  onClick={() =>
                    setPendingAction({
                      action: 'stop',
                      title: 'Matikan Server?',
                      description:
                        'Server akan mengirim perintah stop agar dunia tersimpan dengan aman sebelum berhenti.',
                      label: 'Matikan',
                      danger: true,
                    })
                  }
                  className="h-11 px-4 rounded-xl bg-red-600 hover:bg-red-500 active:scale-[0.98] disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>Matikan</span>
                </button>
                <button
                  type="button"
                  disabled={busyAction !== null || isTransitioning}
                  onClick={() =>
                    setPendingAction({
                      action: 'restart',
                      title: 'Restart Server?',
                      description:
                        'Semua pemain yang sedang bermain akan terputus sementara hingga server aktif kembali.',
                      label: 'Restart',
                      danger: false,
                    })
                  }
                  className="h-11 px-4 rounded-xl bg-white/12 hover:bg-white/20 text-white font-medium text-sm flex items-center justify-center gap-2 border border-white/15 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCw className="w-4 h-4" />
                  <span>Restart</span>
                </button>
              </>
            )}

            {isOnline && (
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void triggerAction('save')}
                className="h-11 px-4 rounded-xl bg-white/10 hover:bg-white/18 text-white font-medium text-sm flex items-center justify-center gap-2 border border-white/15 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                <span>Simpan Dunia</span>
              </button>
            )}

            {status === 'stopping' && (
              <button
                type="button"
                onClick={() =>
                  setPendingAction({
                    action: 'kill',
                    title: 'Hentikan Paksa?',
                    description:
                      'Proses Java akan diputus seketika. Gunakan hanya jika server macet agar data dunia tidak rusak.',
                    label: 'Hentikan Paksa',
                    danger: true,
                  })
                }
                className="h-11 px-4 rounded-xl bg-red-900/70 hover:bg-red-800 text-red-100 font-medium text-sm flex items-center justify-center gap-2 border border-red-500/30 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Skull className="w-4 h-4" />
                <span>Kill</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Notice banner when in Bridge mode but laptop disconnected */}
      {config.mode === 'bridge' && !agent.connected && (
        <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 sm:p-5 rounded-2xl bg-amber-500/8 border border-amber-500/25">
          <div className="flex items-start gap-3">
            <Laptop className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Menunggu koneksi laptop
              </h2>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                Jalankan file <span className="font-mono">mc-bridge.mjs</span> di folder server Minecraft laptop Anda agar panel ini terhubung langsung.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenLaptop}
            className="h-10 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold shrink-0 transition-colors cursor-pointer whitespace-nowrap"
          >
            Panduan Laptop
          </button>
        </section>
      )}

      {/* 4-column Live Telemetry Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">CPU Host</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {telemetry.cpu.toFixed(1)}%
            </div>
          </div>
          <div className="mt-3">
            <Sparkline
              values={history.map((p) => p.cpu)}
              max={100}
              strokeClass={telemetry.cpu > 85 ? 'stroke-red-500' : telemetry.cpu > 65 ? 'stroke-amber-500' : 'stroke-emerald-500'}
              fillClass={telemetry.cpu > 85 ? 'fill-red-500/12' : telemetry.cpu > 65 ? 'fill-amber-500/12' : 'fill-emerald-500/12'}
            />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400">Memori RAM</span>
              <span className="text-xs font-mono tabular-nums text-slate-400">{ramPct}%</span>
            </div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {formatRamGb(telemetry.ramUsedMb)}
            </div>
            <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              dari {formatRamGb(telemetry.ramTotalMb)}
            </div>
          </div>
          <div className="mt-2.5 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                ramPct > 88 ? 'bg-red-500' : ramPct > 72 ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${ramPct}%` }}
            />
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 flex flex-col justify-between">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Performa TPS</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {isOnline ? telemetry.tps.toFixed(1) : '—'}
            </div>
          </div>
          <div className="mt-3">
            <Sparkline
              values={history.map((p) => p.tps)}
              max={20}
              strokeClass="stroke-emerald-500"
              fillClass="fill-emerald-500/12"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenPlayers}
          className="text-left p-4 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col justify-between cursor-pointer"
        >
          <div>
            <div className="flex items-center justify-between">
              <span className="text-xs text-slate-500 dark:text-slate-400">Pemain Online</span>
              <ArrowUpRight className="w-4 h-4 text-slate-400" />
            </div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {players.length}
              <span className="text-sm font-normal text-slate-400"> / {world.maxPlayers}</span>
            </div>
          </div>
          <div className="mt-3 text-xs text-slate-500 dark:text-slate-400 truncate">
            {players.length > 0 ? players.map((p) => p.name).join(', ') : 'Belum ada pemain aktif'}
          </div>
        </button>
      </section>

      {/* Split Lower Row: World Status + Recent Terminal Preview */}
      <section className="grid lg:grid-cols-12 gap-4 sm:gap-6 items-stretch">
        {/* World Summary */}
        <div className="lg:col-span-5 p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 flex flex-col">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Status Dunia</h2>
          <dl className="mt-4 divide-y divide-slate-100 dark:divide-slate-800/80 text-sm flex-1">
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Waktu Dunia</dt>
              <dd className="font-medium font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {formatMcTime(world.timeOfDay)}
              </dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Cuaca</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100">
                {getWeatherLabel(world.weather)}
              </dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Kesulitan</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100">
                {getDifficultyLabel(world.difficulty)}
              </dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Aturan Utama</dt>
              <dd className="text-xs text-slate-700 dark:text-slate-300">
                {world.keepInventory ? 'KeepInv Aktif' : 'KeepInv Mati'}
                <span className="mx-1.5" aria-hidden="true">·</span>
                {world.pvp ? 'PvP Aktif' : 'PvP Mati'}
              </dd>
            </div>
            <div className="py-3 flex items-center justify-between gap-4">
              <dt className="text-slate-500 dark:text-slate-400">Perangkat Host</dt>
              <dd className="text-xs font-mono text-slate-700 dark:text-slate-300 truncate max-w-[180px]">
                {config.mode === 'bridge'
                  ? agent.connected
                    ? agent.hostname
                    : 'Belum terhubung'
                  : getModeLabel(config.mode)}
              </dd>
            </div>
          </dl>
        </div>

        {/* Recent Console Output */}
        <div className="lg:col-span-7 p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 flex flex-col">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Aktivitas Terminal Terbaru
            </h2>
            <button
              type="button"
              onClick={onOpenTerminal}
              className="h-9 px-3 rounded-lg text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>Buka Terminal</span>
            </button>
          </div>

          <div className="flex-1 rounded-xl bg-slate-950 p-3.5 font-mono text-xs leading-relaxed space-y-2 overflow-hidden">
            {recentLogs.length === 0 ? (
              <p className="text-slate-500">Belum ada log server.</p>
            ) : (
              recentLogs.map((entry) => (
                <div key={entry.id} className="flex gap-2.5 items-baseline">
                  <span className="text-slate-500 tabular-nums shrink-0">
                    {formatTimeClock(entry.ts)}
                  </span>
                  <span
                    className={`break-words min-w-0 ${
                      entry.level === 'error'
                        ? 'text-red-400'
                        : entry.level === 'warn'
                          ? 'text-amber-400'
                          : entry.level === 'command'
                            ? 'text-emerald-400'
                            : entry.level === 'join'
                              ? 'text-sky-400'
                              : entry.level === 'chat'
                                ? 'text-white'
                                : 'text-slate-300'
                    }`}
                  >
                    {entry.message}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <ConfirmSheet
        open={pendingAction !== null}
        title={pendingAction?.title || ''}
        description={pendingAction?.description || ''}
        confirmLabel={pendingAction?.label || 'Lanjutkan'}
        danger={pendingAction?.danger ?? true}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => {
          if (pendingAction) {
            const act = pendingAction.action;
            setPendingAction(null);
            void triggerAction(act);
          }
        }}
      />
    </div>
  );
}
