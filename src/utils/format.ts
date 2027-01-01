import type { Difficulty, ServerMode, ServerStatus, WeatherType } from '../types.ts';

export function formatUptime(sec: number): string {
  if (sec <= 0) return '0m';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}h ${h}j ${m}m`;
  if (h > 0) return `${h}j ${m}m`;
  if (m > 0) return `${m}m ${s}d`;
  return `${s}d`;
}

export function formatTimeClock(ts: number): string {
  return new Date(ts).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatMcTime(ticks: number): string {
  const normalized = ((ticks % 24000) + 24000) % 24000;
  const totalMinutes = Math.floor(((normalized + 6000) % 24000) * (1440 / 24000));
  const h = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const m = String(totalMinutes % 60).padStart(2, '0');
  if (normalized >= 0 && normalized < 5000) return `Pagi · ${h}:${m}`;
  if (normalized < 11500) return `Siang · ${h}:${m}`;
  if (normalized < 13800) return `Senja · ${h}:${m}`;
  return `Malam · ${h}:${m}`;
}

export function formatRamGb(mb: number): string {
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

export function getStatusLabel(status: ServerStatus): string {
  switch (status) {
    case 'online':
      return 'Aktif';
    case 'starting':
      return 'Menyalakan';
    case 'stopping':
      return 'Mematikan';
    case 'error':
      return 'Gangguan';
    default:
      return 'Mati';
  }
}

export function getModeLabel(mode: ServerMode): string {
  switch (mode) {
    case 'bridge':
      return 'Bridge Laptop';
    case 'local':
      return 'Host Lokal';
    case 'rcon':
      return 'RCON Langsung';
    default:
      return 'Mode Uji Lokal';
  }
}

export function getWeatherLabel(w: WeatherType): string {
  if (w === 'rain') return 'Hujan';
  if (w === 'thunder') return 'Badai';
  return 'Cerah';
}

export function getDifficultyLabel(d: Difficulty): string {
  if (d === 'peaceful') return 'Peaceful';
  if (d === 'easy') return 'Mudah';
  if (d === 'hard') return 'Sulit';
  return 'Normal';
}
