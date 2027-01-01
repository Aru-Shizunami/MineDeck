import { useState } from 'react';
import type { FormEvent } from 'react';
import { Lock, ShieldCheck, ArrowRight, Eye, EyeOff } from 'lucide-react';

const HERO_IMAGE = '/src/assets/images/hero_minecraft_server_1798786494851.jpg';

interface AuthScreenProps {
  mode: 'setup_required' | 'login_required';
  envPasscodeActive: boolean;
  onSetup: (passcode: string) => Promise<string | null>;
  onLogin: (passcode: string) => Promise<string | null>;
}

export function AuthScreen({ mode, envPasscodeActive, onSetup, onLogin }: AuthScreenProps) {
  const [passcode, setPasscode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const isSetup = mode === 'setup_required';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = passcode.trim();
    if (trimmed.length < 4) {
      setError('PIN atau kata sandi minimal 4 karakter.');
      return;
    }
    if (isSetup && trimmed !== confirm.trim()) {
      setError('Konfirmasi PIN tidak cocok.');
      return;
    }
    setBusy(true);
    try {
      const err = isSetup ? await onSetup(trimmed) : await onLogin(trimmed);
      if (err) setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full grid lg:grid-cols-12 bg-slate-50 dark:bg-[#0B0F14] text-slate-900 dark:text-slate-100">
      {/* Left cinematic panel on desktop */}
      <div className="hidden lg:flex lg:col-span-7 relative overflow-hidden bg-slate-950">
        {!imgFailed && (
          <img
            src={HERO_IMAGE}
            alt="Arsitektur voxel gelap dengan lentera zamrud"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-80"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(11,15,20,0.45) 0%, rgba(11,15,20,0.68) 60%, rgba(11,15,20,0.95) 100%)',
          }}
        />
        <div className="relative z-10 flex flex-col justify-between p-12 w-full">
          <div className="text-xl font-bold tracking-tight text-white">MineDeck</div>
          <div className="max-w-xl">
            <h1 className="text-4xl font-semibold tracking-tight text-white leading-tight [text-wrap:balance]">
              Kendalikan server Minecraft laptop Anda dari mana saja.
            </h1>
            <p className="mt-4 text-base text-slate-300 leading-relaxed">
              Pantau beban CPU dan RAM secara langsung, nyalakan atau matikan server dengan aman, akses terminal penuh, dan jalankan perintah admin dari handphone.
            </p>
            <div className="mt-8 flex items-center gap-3 text-xs text-slate-300">
              <span>WebSocket Real-Time</span>
              <span aria-hidden="true">·</span>
              <span>Tanpa Port Forwarding</span>
              <span aria-hidden="true">·</span>
              <span>Autentikasi Token</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right form panel */}
      <div className="lg:col-span-5 flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-14">
        <div className="w-full max-w-md mx-auto">
          <div className="lg:hidden mb-8">
            <div className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">MineDeck</div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Kontrol server Minecraft self-hosting dari handphone
            </p>
          </div>

          <div className="mb-8">
            <div className="inline-flex items-center justify-center w-11 h-11 rounded-2xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 mb-4">
              {isSetup ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {isSetup ? 'Buat PIN Admin Pertama' : 'Buka Panel Admin'}
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {isSetup
                ? 'Atur PIN atau kata sandi agar hanya Anda yang dapat menyalakan, mematikan, dan mengirim perintah ke server.'
                : 'Masukkan PIN atau kata sandi admin untuk membuka konsol server dan pemantauan langsung.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="admin-passcode"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                {isSetup ? 'PIN / Kata Sandi Admin' : 'PIN / Kata Sandi'}
              </label>
              <div className="relative">
                <input
                  id="admin-passcode"
                  type={showPass ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  autoComplete={isSetup ? 'new-password' : 'current-password'}
                  placeholder={isSetup ? 'Minimal 4 karakter' : 'Masukkan PIN admin'}
                  className="w-full h-12 px-4 pr-12 rounded-xl bg-white dark:bg-[#121821] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 text-sm"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                  className="absolute right-1 top-1 h-10 w-10 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {isSetup && (
              <div>
                <label
                  htmlFor="admin-passcode-confirm"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Ulangi PIN / Kata Sandi
                </label>
                <input
                  id="admin-passcode-confirm"
                  type={showPass ? 'text' : 'password'}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  placeholder="Ketik ulang PIN Anda"
                  className="w-full h-12 px-4 rounded-xl bg-white dark:bg-[#121821] border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/50 focus:border-emerald-500 text-sm"
                  required
                />
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-700 dark:text-red-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full h-12 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer whitespace-nowrap"
            >
              <span>{busy ? 'Memverifikasi...' : isSetup ? 'Simpan & Masuk' : 'Masuk ke Panel'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <p className="mt-6 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            {envPasscodeActive
              ? 'PIN admin dikunci melalui variabel environment ADMIN_PASSCODE.'
              : 'Sesi hanya disimpan sementara di memori browser. Untuk penggunaan permanen, atur ADMIN_PASSCODE di pengaturan Secrets.'}
          </p>
        </div>
      </div>
    </div>
  );
}
