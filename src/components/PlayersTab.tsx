import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  ChevronRight,
  Shield,
  ShieldOff,
  UserX,
  Ban,
  MessageSquare,
  X,
  UserPlus,
  Trash2,
} from 'lucide-react';
import type { GameMode, PlayerInfo, PublicServerSnapshot } from '../types.ts';
import { formatTimeClock } from '../utils/format.ts';
import { ConfirmSheet } from './ConfirmSheet.tsx';

interface PlayersTabProps {
  snapshot: PublicServerSnapshot;
  onSendCommand: (command: string) => Promise<boolean>;
}

export function PlayersTab({ snapshot, onSendCommand }: PlayersTabProps) {
  const [selected, setSelected] = useState<PlayerInfo | null>(null);
  const [whisper, setWhisper] = useState('');
  const [newWhitelistName, setNewWhitelistName] = useState('');
  const [confirmBan, setConfirmBan] = useState<string | null>(null);

  const { players, whitelist, banned, world, audit, status } = snapshot;
  const activePlayer = selected ? players.find((p) => p.name === selected.name) || null : null;
  const offline = status !== 'online';

  const handleAddWhitelist = async (e: FormEvent) => {
    e.preventDefault();
    const name = newWhitelistName.trim().replace(/[^A-Za-z0-9_]/g, '');
    if (!name) return;
    const ok = await onSendCommand(`whitelist add ${name}`);
    if (ok) setNewWhitelistName('');
  };

  const handleWhisper = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePlayer || !whisper.trim()) return;
    const ok = await onSendCommand(`msg ${activePlayer.name} ${whisper.trim()}`);
    if (ok) setWhisper('');
  };

  return (
    <div className="space-y-6">
      {/* Online Players List */}
      <section className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800">
        <div className="flex items-baseline justify-between gap-4 mb-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Pemain Online
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {players.length} / {world.maxPlayers}
          </span>
        </div>

        {players.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
            {offline
              ? 'Server sedang mati. Nyalakan server untuk memantau pemain aktif.'
              : 'Belum ada pemain yang sedang bermain saat ini.'}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {players.map((player) => (
              <button
                key={player.name}
                type="button"
                onClick={() => setSelected(player)}
                className="w-full py-3.5 px-2 -mx-2 rounded-xl flex items-center justify-between gap-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-semibold font-mono text-sm flex items-center justify-center shrink-0">
                    {player.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {player.name}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span className="capitalize">{player.gamemode}</span>
                      <span aria-hidden="true">·</span>
                      <span>{player.isOp ? 'Admin (OP)' : 'Pemain'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{player.pingMs} ms</span>
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Whitelist & Banned Lists */}
      <section className="grid md:grid-cols-2 gap-4 sm:gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Whitelist</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Batasi siapa saja yang boleh masuk server
              </p>
            </div>
            <button
              type="button"
              disabled={offline}
              onClick={() =>
                void onSendCommand(`whitelist ${world.whitelistEnabled ? 'off' : 'on'}`)
              }
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                world.whitelistEnabled
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {world.whitelistEnabled ? 'Aktif' : 'Mati'}
            </button>
          </div>

          <form onSubmit={handleAddWhitelist} className="flex gap-2">
            <input
              type="text"
              value={newWhitelistName}
              onChange={(e) => setNewWhitelistName(e.target.value)}
              placeholder="Tambah username..."
              className="flex-1 h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            <button
              type="submit"
              disabled={offline || !newWhitelistName.trim()}
              className="h-11 px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              <span>Tambah</span>
            </button>
          </form>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {whitelist.length === 0 ? (
              <p className="py-3 text-xs text-slate-500">Daftar whitelist kosong.</p>
            ) : (
              whitelist.map((name) => (
                <div key={name} className="py-2.5 flex items-center justify-between text-sm">
                  <span className="font-mono text-slate-800 dark:text-slate-200">{name}</span>
                  <button
                    type="button"
                    disabled={offline}
                    onClick={() => void onSendCommand(`whitelist remove ${name}`)}
                    aria-label={`Hapus ${name} dari whitelist`}
                    className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-500/10 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Daftar Blokir (Ban)</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pemain yang tidak diizinkan mengakses server
            </p>
          </div>
          {banned.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Tidak ada pemain yang sedang diblokir.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {banned.map((name) => (
                <div key={name} className="py-2.5 flex items-center justify-between gap-3">
                  <span className="font-mono text-sm text-slate-800 dark:text-slate-200">{name}</span>
                  <button
                    type="button"
                    disabled={offline}
                    onClick={() => void onSendCommand(`pardon ${name}`)}
                    className="h-9 px-3 rounded-lg text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                  >
                    Cabut Ban
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Compact Admin Audit History */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              Riwayat Aksi Admin Terbaru
            </h3>
            {audit.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada aksi tercatat.</p>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {audit.slice(0, 8).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-baseline justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {entry.action}
                      </span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {entry.detail}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-slate-400 shrink-0">
                      {formatTimeClock(entry.ts)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Player Action Bottom Sheet / Modal */}
      {activePlayer && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
          onClick={() => setSelected(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 p-6 pb-8 sm:pb-6 shadow-2xl space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto -mt-2" />
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                  {activePlayer.name}
                </h3>
                <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                  {activePlayer.dimension} · {Math.round(activePlayer.x)}, {Math.round(activePlayer.y)}, {Math.round(activePlayer.z)} · {activePlayer.pingMs} ms
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Tutup panel pemain"
                className="h-10 w-10 flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Gamemode Switcher */}
            <div>
              <div className="text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                Mode Permainan
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(['survival', 'creative', 'adventure', 'spectator'] as GameMode[]).map((gm) => (
                  <button
                    key={gm}
                    type="button"
                    onClick={() => void onSendCommand(`gamemode ${gm} ${activePlayer.name}`)}
                    className={`h-11 rounded-xl border text-xs font-medium capitalize transition-colors cursor-pointer ${
                      activePlayer.gamemode === gm
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'bg-slate-50 dark:bg-[#0B0F14] border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {gm}
                  </button>
                ))}
              </div>
            </div>

            {/* Private Message */}
            <form onSubmit={handleWhisper} className="flex gap-2">
              <div className="relative flex-1">
                <MessageSquare className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={whisper}
                  onChange={(e) => setWhisper(e.target.value)}
                  placeholder="Kirim pesan pribadi..."
                  className="w-full h-11 pl-9 pr-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>
              <button
                type="submit"
                disabled={!whisper.trim()}
                className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                Kirim
              </button>
            </form>

            {/* Moderation Buttons */}
            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() =>
                  void onSendCommand(`${activePlayer.isOp ? 'deop' : 'op'} ${activePlayer.name}`)
                }
                className="h-12 px-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {activePlayer.isOp ? <ShieldOff className="w-4 h-4" /> : <Shield className="w-4 h-4 text-emerald-500" />}
                <span>{activePlayer.isOp ? 'Cabut OP' : 'OP'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  void onSendCommand(`kick ${activePlayer.name} Dikeluarkan oleh admin`);
                  setSelected(null);
                }}
                className="h-12 px-2 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <UserX className="w-4 h-4" />
                <span>Kick</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmBan(activePlayer.name)}
                className="h-12 px-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Ban className="w-4 h-4" />
                <span>Ban</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmSheet
        open={confirmBan !== null}
        title={`Blokir ${confirmBan}?`}
        description="Pemain ini akan langsung dikeluarkan dan tidak bisa masuk lagi hingga Anda mencabut blokir."
        confirmLabel="Blokir Pemain"
        danger
        onCancel={() => setConfirmBan(null)}
        onConfirm={() => {
          if (confirmBan) {
            void onSendCommand(`ban ${confirmBan}`);
            setConfirmBan(null);
            setSelected(null);
          }
        }}
      />
    </div>
  );
}
