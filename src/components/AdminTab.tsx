import { useState } from 'react';
import type { FormEvent } from 'react';
import {
  Sun,
  Sunrise,
  Sunset,
  Moon,
  CloudRain,
  CloudLightning,
  Sparkles,
  Megaphone,
  Save,
  Package,
  MapPin,
} from 'lucide-react';
import type { Difficulty, PublicServerSnapshot } from '../types.ts';
import { getDifficultyLabel, getWeatherLabel } from '../utils/format.ts';

interface AdminTabProps {
  snapshot: PublicServerSnapshot;
  onSendCommand: (command: string) => Promise<boolean>;
}

export function AdminTab({ snapshot, onSendCommand }: AdminTabProps) {
  const [broadcast, setBroadcast] = useState('');
  const [itemPlayer, setItemPlayer] = useState('');
  const [itemName, setItemName] = useState('diamond');
  const [itemQty, setItemQty] = useState('8');
  const [tpPlayer, setTpPlayer] = useState('');
  const [tpCoords, setTpCoords] = useState('0 68 0');
  const [busy, setBusy] = useState<string | null>(null);

  const { world, players, status } = snapshot;
  const offline = status !== 'online';

  const run = async (key: string, cmd: string): Promise<boolean> => {
    setBusy(key);
    try {
      return await onSendCommand(cmd);
    } finally {
      setBusy(null);
    }
  };

  const handleBroadcast = async (e: FormEvent) => {
    e.preventDefault();
    const text = broadcast.trim();
    if (!text) return;
    const ok = await run('say', `say ${text}`);
    if (ok) setBroadcast('');
  };

  const handleGive = async (e: FormEvent) => {
    e.preventDefault();
    const target = (itemPlayer || players[0]?.name || '').trim();
    const item = itemName.trim().toLowerCase().replace(/[^a-z0-9_:]/g, '');
    const qty = Math.max(1, Math.min(640, parseInt(itemQty, 10) || 1));
    if (!target || !item) return;
    await run('give', `give ${target} ${item} ${qty}`);
  };

  const handleTeleport = async (e: FormEvent) => {
    e.preventDefault();
    const target = (tpPlayer || players[0]?.name || '').trim();
    const coords = tpCoords.trim().replace(/[^0-9.\-\s~]/g, '');
    if (!target || coords.split(/\s+/).length < 3) return;
    await run('tp', `tp ${target} ${coords}`);
  };

  return (
    <div className="space-y-6">
      {offline && (
        <div className="p-4 rounded-2xl bg-amber-500/8 border border-amber-500/25 text-xs text-slate-700 dark:text-amber-200">
          Server sedang mati. Nyalakan server di tab Ringkasan terlebih dahulu agar perintah admin dapat dijalankan.
        </div>
      )}

      {/* Broadcast Announcement */}
      <section className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <Megaphone className="w-4 h-4 text-emerald-500" />
          <h2>Pengumuman Server</h2>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Kirim pesan langsung ke layar obrolan semua pemain yang sedang aktif.
        </p>
        <form onSubmit={handleBroadcast} className="mt-4 flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={broadcast}
            onChange={(e) => setBroadcast(e.target.value)}
            placeholder="Contoh: Server akan restart dalam 5 menit..."
            className="flex-1 h-11 px-4 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
          <button
            type="submit"
            disabled={!broadcast.trim() || offline || busy === 'say'}
            className="h-11 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Kirim Pesan
          </button>
        </form>
      </section>

      {/* Time & Weather Grid */}
      <section className="grid md:grid-cols-2 gap-4 sm:gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Waktu Dunia</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Atur waktu Minecraft seketika untuk seluruh pemain.
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {[
              { id: 'day', label: 'Pagi', icon: Sunrise },
              { id: 'noon', label: 'Siang', icon: Sun },
              { id: 'sunset', label: 'Senja', icon: Sunset },
              { id: 'night', label: 'Malam', icon: Moon },
            ].map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                disabled={offline || busy !== null}
                onClick={() => void run(`time-${id}`, `time set ${id}`)}
                className="h-12 px-4 rounded-xl bg-slate-50 dark:bg-[#0B0F14] hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-sm font-medium text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Icon className="w-4 h-4 text-emerald-500" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Cuaca</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Saat ini: {getWeatherLabel(world.weather)}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Ubah kondisi cuaca di overworld.
          </p>
          <div className="mt-4 grid grid-cols-3 gap-2.5">
            {[
              { id: 'clear', label: 'Cerah', icon: Sparkles },
              { id: 'rain', label: 'Hujan', icon: CloudRain },
              { id: 'thunder', label: 'Badai', icon: CloudLightning },
            ].map(({ id, label, icon: Icon }) => {
              const active = world.weather === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={offline || busy !== null}
                  onClick={() => void run(`weather-${id}`, `weather ${id}`)}
                  className={`h-14 px-2 rounded-xl border text-xs font-medium flex flex-col items-center justify-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-50 dark:bg-[#0B0F14] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Difficulty & Gamerules */}
      <section className="grid md:grid-cols-2 gap-4 sm:gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Tingkat Kesulitan</h2>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {getDifficultyLabel(world.difficulty)}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(['peaceful', 'easy', 'normal', 'hard'] as Difficulty[]).map((d) => {
              const active = world.difficulty === d;
              return (
                <button
                  key={d}
                  type="button"
                  disabled={offline || busy !== null}
                  onClick={() => void run(`diff-${d}`, `difficulty ${d}`)}
                  className={`h-11 px-3 rounded-xl border text-xs font-medium disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : 'bg-slate-50 dark:bg-[#0B0F14] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {getDifficultyLabel(d)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Aturan & Sistem</h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            <div className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">Keep Inventory</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Barang tidak jatuh saat pemain mati</div>
              </div>
              <button
                type="button"
                disabled={offline || busy !== null}
                onClick={() => void run('keepinv', `gamerule keepInventory ${!world.keepInventory}`)}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  world.keepInventory
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {world.keepInventory ? 'Aktif' : 'Mati'}
              </button>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">PvP Pemain</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">Izinkan pemain saling menyerang</div>
              </div>
              <button
                type="button"
                disabled={offline || busy !== null}
                onClick={() => void run('pvp', `gamerule pvp ${!world.pvp}`)}
                className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  world.pvp
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {world.pvp ? 'Aktif' : 'Mati'}
              </button>
            </div>
          </div>
          <button
            type="button"
            disabled={offline || busy !== null}
            onClick={() => void run('save-all', 'save-all')}
            className="w-full h-11 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-2 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>Simpan Semua Dunia Sekarang</span>
          </button>
        </div>
      </section>

      {/* Give Item & Teleport Forms */}
      <section className="grid md:grid-cols-2 gap-4 sm:gap-6">
        <form
          onSubmit={handleGive}
          className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <Package className="w-4 h-4 text-emerald-500" />
            <h2>Kirim Item (/give)</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              value={itemPlayer}
              onChange={(e) => setItemPlayer(e.target.value)}
              placeholder={players[0]?.name || 'Nama pemain'}
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            <input
              type="text"
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              placeholder="diamond"
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            <input
              type="number"
              min={1}
              max={640}
              value={itemQty}
              onChange={(e) => setItemQty(e.target.value)}
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>
          <button
            type="submit"
            disabled={offline || busy === 'give'}
            className="w-full h-11 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold text-xs hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
          >
            Berikan Item
          </button>
        </form>

        <form
          onSubmit={handleTeleport}
          className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
            <MapPin className="w-4 h-4 text-emerald-500" />
            <h2>Teleport Pemain (/tp)</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={tpPlayer}
              onChange={(e) => setTpPlayer(e.target.value)}
              placeholder={players[0]?.name || 'Nama pemain'}
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
            <input
              type="text"
              value={tpCoords}
              onChange={(e) => setTpCoords(e.target.value)}
              placeholder="0 68 0"
              className="h-11 px-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>
          <button
            type="submit"
            disabled={offline || busy === 'tp'}
            className="w-full h-11 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold text-xs hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
          >
            Teleport Sekarang
          </button>
        </form>
      </section>
    </div>
  );
}
