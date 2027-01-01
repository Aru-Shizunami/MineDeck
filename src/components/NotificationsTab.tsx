import { useEffect, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import {
  Bell,
  BellOff,
  Check,
  Send,
  Smartphone,
  Trash2,
  LogIn,
  LogOut,
  AlertTriangle,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase.ts';
import type { AlertSettings, PublicServerSnapshot, ServerAlert } from '../types.ts';
import {
  detectDeviceInfo,
  ensureUserProfile,
  listAlertHistory,
  listDeviceTokens,
  loadAlertSettings,
  markAlertRead,
  persistAlertRecord,
  removeDeviceToken,
  requestFcmToken,
  saveAlertSettings,
  saveDeviceToken,
} from '../services/notificationsService.ts';
import type { StoredAlertItem, StoredDeviceToken } from '../services/notificationsService.ts';
import { formatTimeClock } from '../utils/format.ts';

interface NotificationsTabProps {
  snapshot: PublicServerSnapshot;
  latestAlert: ServerAlert | null;
  onUpdateAlertSettings: (patch: Partial<AlertSettings>) => Promise<AlertSettings | null>;
  onRegisterTokenBackend: (token: string) => Promise<boolean>;
  onUnregisterTokenBackend: (token: string) => Promise<void>;
  onFetchStatus: () => Promise<{ fcmServerConfigured: boolean; registeredDevices: number } | null>;
  onSendTest: () => Promise<void>;
  onNotify: (kind: 'ok' | 'error' | 'info', text: string) => void;
}

export function NotificationsTab({
  snapshot,
  latestAlert,
  onUpdateAlertSettings,
  onRegisterTokenBackend,
  onUnregisterTokenBackend,
  onFetchStatus,
  onSendTest,
  onNotify,
}: NotificationsTabProps) {
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );
  const [settings, setSettings] = useState<AlertSettings>(snapshot.alertSettings);
  const [devices, setDevices] = useState<StoredDeviceToken[]>([]);
  const [cloudAlerts, setCloudAlerts] = useState<StoredAlertItem[]>([]);
  const [activeToken, setActiveToken] = useState<string | null>(null);
  const [serverFcmStatus, setServerFcmStatus] = useState<{ fcmServerConfigured: boolean; registeredDevices: number } | null>(null);
  const [busyEnable, setBusyEnable] = useState(false);
  const [busySave, setBusySave] = useState(false);
  const [busyTest, setBusyTest] = useState(false);
  const [infoNote, setInfoNote] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    void onFetchStatus().then((st) => {
      if (st) setServerFcmStatus(st);
    });
  }, [onFetchStatus]);

  // Load user's Firestore settings, tokens, and history when signed in
  useEffect(() => {
    if (!authReady || !fbUser) {
      setDevices([]);
      setCloudAlerts([]);
      return;
    }

    let cancelled = false;
    const hydrate = async () => {
      try {
        await ensureUserProfile(fbUser);
        const [savedSettings, savedTokens, savedAlerts] = await Promise.all([
          loadAlertSettings(fbUser.uid),
          listDeviceTokens(fbUser.uid),
          listAlertHistory(fbUser.uid),
        ]);
        if (cancelled) return;
        if (savedSettings) {
          setSettings(savedSettings);
          void onUpdateAlertSettings(savedSettings);
        }
        setDevices(savedTokens);
        setCloudAlerts(savedAlerts);
        for (const dev of savedTokens) {
          if (dev.enabled && dev.token) {
            void onRegisterTokenBackend(dev.token);
          }
        }
      } catch (err) {
        if (!cancelled) {
          onNotify('error', 'Gagal memuat preferensi notifikasi dari Firestore.');
          console.error(err);
        }
      }
    };
    void hydrate();

    return () => {
      cancelled = true;
    };
  }, [authReady, fbUser, onUpdateAlertSettings, onRegisterTokenBackend, onNotify]);

  // Persist new live alerts to Firestore when user is signed in
  useEffect(() => {
    if (!fbUser || !latestAlert) return;
    void persistAlertRecord(fbUser.uid, latestAlert)
      .then(() => listAlertHistory(fbUser.uid))
      .then((list) => setCloudAlerts(list))
      .catch(() => {});
  }, [fbUser, latestAlert]);

  const handleEnableNotifications = async () => {
    setBusyEnable(true);
    setInfoNote(null);
    try {
      const result = await requestFcmToken();
      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermission(Notification.permission);
      }
      if (result.token) {
        setActiveToken(result.token);
        await onRegisterTokenBackend(result.token);
        if (fbUser) {
          const dev = detectDeviceInfo();
          await saveDeviceToken(fbUser.uid, result.token, dev.label, dev.platform);
          const refreshed = await listDeviceTokens(fbUser.uid);
          setDevices(refreshed);
        }
        const st = await onFetchStatus();
        if (st) setServerFcmStatus(st);
        onNotify('ok', 'Notifikasi push FCM berhasil diaktifkan pada perangkat ini.');
      } else if (result.reason) {
        setInfoNote(result.reason);
        if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
          onNotify('ok', 'Izin notifikasi perangkat aktif.');
        } else {
          onNotify('info', result.reason);
        }
      }
    } finally {
      setBusyEnable(false);
    }
  };

  const handleSaveSettings = async () => {
    setBusySave(true);
    try {
      await onUpdateAlertSettings(settings);
      if (fbUser) {
        await saveAlertSettings(fbUser.uid, settings);
      }
    } finally {
      setBusySave(false);
    }
  };

  const handleGoogleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      onNotify('ok', 'Akun Google terhubung untuk sinkronisasi FCM.');
    } catch {
      onNotify('error', 'Gagal masuk dengan Google. Coba lagi.');
    }
  };

  const handleGoogleSignOut = async () => {
    await signOut(auth);
    setDevices([]);
    setCloudAlerts([]);
    onNotify('info', 'Sinkronisasi akun Google dilepas.');
  };

  const handleRemoveDevice = async (dev: StoredDeviceToken) => {
    if (!fbUser) return;
    await removeDeviceToken(fbUser.uid, dev.id);
    await onUnregisterTokenBackend(dev.token);
    if (activeToken === dev.token) setActiveToken(null);
    setDevices((prev) => prev.filter((d) => d.id !== dev.id));
    onNotify('ok', 'Perangkat dihapus dari daftar notifikasi.');
  };

  const handleTest = async () => {
    setBusyTest(true);
    try {
      await onSendTest();
    } finally {
      setBusyTest(false);
    }
  };

  const displayedAlerts =
    cloudAlerts.length > 0
      ? cloudAlerts.map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          severity: a.severity,
          ts: a.ts,
          read: a.read,
          fromCloud: true,
        }))
      : snapshot.alerts.map((a) => ({
          id: a.id,
          title: a.title,
          body: a.body,
          severity: a.severity,
          ts: a.ts,
          read: true,
          fromCloud: false,
        }));

  const permissionLabel =
    permission === 'granted'
      ? 'Aktif'
      : permission === 'denied'
        ? 'Diblokir di Browser'
        : permission === 'unsupported'
          ? 'Tidak Didukung'
          : 'Belum Diaktifkan';

  return (
    <div className="space-y-6">
      {/* Main Push Activation Card */}
      <section className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              {permission === 'granted' ? <Bell className="w-5 h-5" /> : <BellOff className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Notifikasi Push Handphone (FCM)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Status izin: <span className="font-semibold text-slate-800 dark:text-slate-200">{permissionLabel}</span>
                {serverFcmStatus && (
                  <>
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    <span>{serverFcmStatus.registeredDevices} token aktif</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={busyEnable}
              onClick={() => void handleEnableNotifications()}
              className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Bell className="w-4 h-4" />
              <span>{busyEnable ? 'Memproses...' : permission === 'granted' ? 'Perbarui Token FCM' : 'Aktifkan Notifikasi'}</span>
            </button>
            <button
              type="button"
              disabled={busyTest}
              onClick={() => void handleTest()}
              className="h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-4 h-4" />
              <span>Uji Kirim</span>
            </button>
          </div>
        </div>

        {infoNote && (
          <div className="p-3.5 rounded-xl bg-amber-500/8 border border-amber-500/25 text-xs text-slate-700 dark:text-amber-200 leading-relaxed">
            {infoNote}
          </div>
        )}

        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          Peringatan real-time otomatis dikirim ke browser/HP saat tab terbuka. Untuk pengiriman latar belakang FCM saat aplikasi ditutup, atur <code className="font-mono">VITE_FCM_VAPID_KEY</code> dan <code className="font-mono">FCM_V1_ACCESS_TOKEN</code> di Settings → Secrets.
        </p>
      </section>

      {/* Alert Threshold Rules */}
      <section className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Aturan Peringatan Otomatis</h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Pilih kondisi yang memicu notifikasi ke perangkat Anda (dengan jeda anti-spam 60 detik per jenis).
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          <ToggleRow
            title="Server Mati atau Terputus"
            desc="Peringatan kritis saat server berhenti, error, atau bridge laptop putus."
            checked={settings.notifyOffline}
            onChange={(v) => setSettings((s) => ({ ...s, notifyOffline: v }))}
          />

          <div className="py-3.5 space-y-2.5">
            <ToggleRow
              compact
              title="Penggunaan CPU Tinggi"
              desc={`Kirim peringatan jika CPU melewati ${settings.cpuThreshold}%.`}
              checked={settings.notifyHighCpu}
              onChange={(v) => setSettings((s) => ({ ...s, notifyHighCpu: v }))}
            />
            {settings.notifyHighCpu && (
              <div className="flex items-center gap-3 pl-0 sm:pl-1">
                <input
                  type="range"
                  min={50}
                  max={99}
                  value={settings.cpuThreshold}
                  onChange={(e) => setSettings((s) => ({ ...s, cpuThreshold: Number(e.target.value) }))}
                  className="flex-1 accent-emerald-600"
                />
                <span className="w-12 text-right font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {settings.cpuThreshold}%
                </span>
              </div>
            )}
          </div>

          <div className="py-3.5 space-y-2.5">
            <ToggleRow
              compact
              title="Penggunaan RAM Tinggi"
              desc={`Kirim peringatan jika RAM melewati ${settings.ramThreshold}%.`}
              checked={settings.notifyHighRam}
              onChange={(v) => setSettings((s) => ({ ...s, notifyHighRam: v }))}
            />
            {settings.notifyHighRam && (
              <div className="flex items-center gap-3 pl-0 sm:pl-1">
                <input
                  type="range"
                  min={50}
                  max={99}
                  value={settings.ramThreshold}
                  onChange={(e) => setSettings((s) => ({ ...s, ramThreshold: Number(e.target.value) }))}
                  className="flex-1 accent-emerald-600"
                />
                <span className="w-12 text-right font-mono tabular-nums text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {settings.ramThreshold}%
                </span>
              </div>
            )}
          </div>

          <ToggleRow
            title="Error Konsol Server"
            desc="Peringatan saat muncul baris log ERROR, FATAL, atau Exception."
            checked={settings.notifyErrors}
            onChange={(v) => setSettings((s) => ({ ...s, notifyErrors: v }))}
          />

          <ToggleRow
            title="Event Pemain (Join / Leave)"
            desc="Beritahu saat pemain masuk atau keluar dari server Minecraft."
            checked={settings.notifyPlayerEvents}
            onChange={(v) => setSettings((s) => ({ ...s, notifyPlayerEvents: v }))}
          />
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            disabled={busySave}
            onClick={() => void handleSaveSettings()}
            className="h-11 px-5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
          >
            {busySave ? 'Menyimpan...' : 'Simpan Aturan'}
          </button>
        </div>
      </section>

      {/* Firebase Account Sync & Registered Devices */}
      <section className="grid md:grid-cols-2 gap-4 sm:gap-6">
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Sinkronisasi Perangkat (Firebase)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Masuk dengan Google untuk menyimpan token FCM dan riwayat peringatan ke cloud Firestore.
              </p>
            </div>
          </div>

          {!fbUser ? (
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              className="w-full h-11 px-4 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium text-slate-900 dark:text-white flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Hubungkan Akun Google</span>
            </button>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-[#0B0F14] border border-slate-200 dark:border-slate-800">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {fbUser.displayName || 'Pengguna Google'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {fbUser.email}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignOut()}
                  aria-label="Lepas akun Google"
                  className="h-9 px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Keluar</span>
                </button>
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Perangkat Terdaftar ({devices.length})
                </h3>
                {devices.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada token FCM tersimpan. Klik "Aktifkan Notifikasi" setelah menambahkan VAPID key.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {devices.map((dev) => (
                      <div key={dev.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Smartphone className="w-4 h-4 text-emerald-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {dev.deviceLabel}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 truncate">
                              {dev.platform} · …{dev.token.slice(-10)}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRemoveDevice(dev)}
                          aria-label={`Hapus ${dev.deviceLabel}`}
                          className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Recent Alerts History */}
        <div className="p-5 rounded-2xl bg-white dark:bg-[#121821] border border-slate-200 dark:border-slate-800 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Riwayat Peringatan Terbaru
          </h2>
          {displayedAlerts.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Belum ada peringatan tercatat. Tekan "Uji Kirim" untuk mencoba alur notifikasi.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto pr-1">
              {displayedAlerts.map((item) => (
                <div key={item.id} className="py-3 flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">
                    {item.severity === 'critical' ? (
                      <ShieldAlert className="w-4 h-4 text-red-500" />
                    ) : item.severity === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                    ) : (
                      <Info className="w-4 h-4 text-emerald-500" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                        {formatTimeClock(item.ts)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {item.body}
                    </p>
                  </div>
                  {item.fromCloud && !item.read && fbUser && (
                    <button
                      type="button"
                      onClick={() => {
                        void markAlertRead(fbUser.uid, item.id).then(() => {
                          setCloudAlerts((prev) =>
                            prev.map((a) => (a.id === item.id ? { ...a, read: true } : a))
                          );
                        });
                      }}
                      aria-label="Tandai sudah dibaca"
                      className="h-8 w-8 rounded-lg flex items-center justify-center text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 shrink-0 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

interface ToggleRowProps {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  compact?: boolean;
}

function ToggleRow({ title, desc, checked, onChange, compact = false }: ToggleRowProps) {
  return (
    <div className={`flex items-center justify-between gap-4 ${compact ? '' : 'py-3.5'}`}>
      <div className="min-w-0">
        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{title}</div>
        <div className="text-xs text-slate-500 dark:text-slate-400">{desc}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
          checked
            ? 'bg-emerald-600 text-white'
            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
        }`}
      >
        {checked ? 'Aktif' : 'Mati'}
      </button>
    </div>
  );
}
