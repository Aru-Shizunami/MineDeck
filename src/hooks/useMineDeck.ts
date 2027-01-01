import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AlertSettings,
  AuthStateResponse,
  PublicServerSnapshot,
  ServerAction,
  ServerAlert,
  ServerConfig,
  WsServerMessage,
} from '../types.ts';
import {
  registerMessagingServiceWorker,
  showLocalNotification,
  subscribeForegroundMessages,
} from '../services/notificationsService.ts';

export interface ToastMessage {
  id: number;
  kind: 'ok' | 'error' | 'info';
  text: string;
}

export function useMineDeck() {
  const [authState, setAuthState] = useState<'loading' | 'setup_required' | 'login_required' | 'authenticated'>('loading');
  const [envPasscodeActive, setEnvPasscodeActive] = useState(false);
  const [appUrl, setAppUrl] = useState('');
  // Auth token lives strictly in React memory (never localStorage/sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<PublicServerSnapshot | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const tokenRef = useRef<string | null>(null);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  tokenRef.current = token;
  const [latestAlert, setLatestAlert] = useState<ServerAlert | null>(null);

  const notify = useCallback((kind: 'ok' | 'error' | 'info', text: string) => {
    setToast({ id: Date.now(), kind, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  useEffect(() => {
    void registerMessagingServiceWorker();
    let unsub: (() => void) | null = null;
    void subscribeForegroundMessages((title, body, category) => {
      void showLocalNotification(title, body, category ? `minedeck-${category}` : undefined);
      notify('info', `${title}: ${body}`);
    }).then((fn) => {
      unsub = fn;
    });
    return () => {
      if (unsub) unsub();
    };
  }, [notify]);

  const checkAuthState = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (tokenRef.current) headers.Authorization = `Bearer ${tokenRef.current}`;
      const res = await fetch('/api/auth/state', { headers });
      if (!res.ok) throw new Error('Gagal memeriksa status autentikasi.');
      const data = (await res.json()) as AuthStateResponse;
      setEnvPasscodeActive(data.envPasscodeActive);
      setAppUrl(data.appUrl);
      setAuthState(data.authState);
      if (data.authState !== 'authenticated') {
        setToken(null);
      }
    } catch {
      setAuthState('login_required');
    }
  }, []);

  useEffect(() => {
    void checkAuthState();
  }, [checkAuthState]);

  const applyServerMessage = useCallback(
    (msg: WsServerMessage) => {
      if (msg.type === 'auth:ok' || msg.type === 'snapshot') {
        setSnapshot(msg.snapshot);
        return;
      }
      if (msg.type === 'auth:error') {
        setToken(null);
        setAuthState('login_required');
        notify('error', msg.message);
        return;
      }
      if (msg.type === 'error') {
        notify('error', msg.message);
        return;
      }

      setSnapshot((prev) => {
        if (!prev) return prev;
        if (msg.type === 'status') {
          return {
            ...prev,
            status: msg.status,
            uptimeSec: msg.uptimeSec,
            startedAt: msg.startedAt,
            lastError: msg.lastError,
          };
        }
        if (msg.type === 'log') {
          if (prev.logs.some((l) => l.id === msg.entry.id)) return prev;
          return { ...prev, logs: [...prev.logs.slice(-299), msg.entry] };
        }
        if (msg.type === 'telemetry') {
          return {
            ...prev,
            telemetry: msg.point,
            uptimeSec: msg.uptimeSec,
            history: [...prev.history.slice(-35), msg.point],
          };
        }
        if (msg.type === 'players') {
          return { ...prev, players: msg.players };
        }
        if (msg.type === 'world') {
          return { ...prev, world: msg.world };
        }
        if (msg.type === 'lists') {
          return { ...prev, whitelist: msg.whitelist, banned: msg.banned };
        }
        if (msg.type === 'audit') {
          if (prev.audit.some((a) => a.id === msg.entry.id)) return prev;
          return { ...prev, audit: [msg.entry, ...prev.audit.slice(0, 59)] };
        }
        if (msg.type === 'alert') {
          if (prev.alerts.some((a) => a.id === msg.alert.id)) return prev;
          if (!seenAlertIdsRef.current.has(msg.alert.id)) {
            seenAlertIdsRef.current.add(msg.alert.id);
            setLatestAlert(msg.alert);
            void showLocalNotification(msg.alert.title, msg.alert.body, `minedeck-${msg.alert.category}`);
            notify(
              msg.alert.severity === 'critical' ? 'error' : 'info',
              `${msg.alert.title}: ${msg.alert.body}`
            );
          }
          return { ...prev, alerts: [msg.alert, ...prev.alerts.slice(0, 39)] };
        }
        if (msg.type === 'agent') {
          return { ...prev, agent: msg.agent };
        }
        if (msg.type === 'config') {
          return { ...prev, mode: msg.config.mode, config: msg.config };
        }
        return prev;
      });
    },
    [notify]
  );

  const fetchSnapshot = useCallback(async (authToken?: string | null) => {
    const activeToken = authToken ?? tokenRef.current;
    if (!activeToken) return false;
    try {
      const res = await fetch('/api/status', {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      if (res.status === 401) {
        setToken(null);
        setSnapshot(null);
        setAuthState('login_required');
        return false;
      }
      if (!res.ok) return false;
      const data = (await res.json()) as PublicServerSnapshot;
      setSnapshot(data);
      return true;
    } catch {
      return false;
    }
  }, []);

  // Manage real-time WebSocket connection + HTTP fallback when authenticated
  useEffect(() => {
    if (!token || authState !== 'authenticated') {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    let cancelled = false;
    let reconnectAttempt = 0;
    let keepaliveTimer: number | null = null;
    void fetchSnapshot(token);

    const scheduleReconnect = () => {
      if (cancelled || !tokenRef.current) return;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      const delay = Math.min(8000, 1500 * Math.pow(1.6, reconnectAttempt));
      reconnectAttempt += 1;
      reconnectTimerRef.current = window.setTimeout(connect, delay);
    };

    const connect = () => {
      if (cancelled) return;
      if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
        return;
      }
      try {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = `${protocol}//${window.location.host}/ws/client`;
        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.addEventListener('open', () => {
          reconnectAttempt = 0;
          setWsConnected(true);
          ws.send(JSON.stringify({ type: 'auth', token }));
          if (keepaliveTimer) window.clearInterval(keepaliveTimer);
          keepaliveTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 20_000);
        });

        ws.addEventListener('message', (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as WsServerMessage;
            applyServerMessage(msg);
          } catch {
            // ignore malformed frames
          }
        });

        ws.addEventListener('error', () => {
          setWsConnected(false);
        });

        ws.addEventListener('close', () => {
          if (keepaliveTimer) {
            window.clearInterval(keepaliveTimer);
            keepaliveTimer = null;
          }
          setWsConnected(false);
          if (wsRef.current === ws) wsRef.current = null;
          scheduleReconnect();
        });
      } catch {
        setWsConnected(false);
        scheduleReconnect();
      }
    };

    const handleResume = () => {
      if (document.visibilityState === 'hidden') return;
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        reconnectAttempt = 0;
        connect();
      }
    };

    window.addEventListener('online', handleResume);
    document.addEventListener('visibilitychange', handleResume);
    connect();

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
      if (keepaliveTimer) window.clearInterval(keepaliveTimer);
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
    };
  }, [token, authState, applyServerMessage, fetchSnapshot]);

  // Fallback HTTP polling if preview proxy blocks or delays WebSocket upgrades
  useEffect(() => {
    if (!token || authState !== 'authenticated' || wsConnected) return;
    const interval = window.setInterval(() => {
      void fetchSnapshot(token);
    }, 2500);
    return () => window.clearInterval(interval);
  }, [token, authState, wsConnected, fetchSnapshot]);

  const setupPasscode = useCallback(
    async (passcode: string): Promise<string | null> => {
      try {
        const res = await fetch('/api/auth/setup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return data.error || 'Gagal menyimpan PIN admin.';
        setToken(data.token);
        setAuthState('authenticated');
        await fetchSnapshot(data.token);
        notify('ok', 'PIN admin aktif. Selamat datang di MineDeck.');
        return null;
      } catch {
        return 'Tidak dapat menghubungi server. Coba muat ulang halaman.';
      }
    },
    [notify, fetchSnapshot]
  );

  const login = useCallback(
    async (passcode: string): Promise<string | null> => {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return data.error || 'Gagal masuk.';
        setToken(data.token);
        setAuthState('authenticated');
        await fetchSnapshot(data.token);
        notify('ok', 'Sesi admin terbuka.');
        return null;
      } catch {
        return 'Tidak dapat menghubungi server. Coba muat ulang halaman.';
      }
    },
    [notify, fetchSnapshot]
  );

  const logout = useCallback(async () => {
    if (tokenRef.current) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenRef.current}` },
      }).catch(() => {});
    }
    setToken(null);
    setSnapshot(null);
    setAuthState('login_required');
  }, []);

  const changePasscode = useCallback(
    async (currentPasscode: string, newPasscode: string): Promise<string | null> => {
      const res = await fetch('/api/auth/change-passcode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: JSON.stringify({ currentPasscode, newPasscode }),
      });
      const data = await res.json();
      if (!res.ok) return data.error || 'Gagal mengganti PIN.';
      setToken(data.token);
      notify('ok', 'PIN admin berhasil diperbarui.');
      return null;
    },
    [notify]
  );

  const sendAction = useCallback(
    async (action: ServerAction): Promise<boolean> => {
      const res = await fetch('/api/server/action', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('error', data.error || 'Aksi gagal dijalankan.');
        return false;
      }
      return true;
    },
    [notify]
  );

  const sendCommand = useCallback(
    async (command: string): Promise<boolean> => {
      const clean = command.trim();
      if (!clean) return false;
      const res = await fetch('/api/server/command', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: JSON.stringify({ command: clean }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('error', data.error || 'Perintah gagal dikirim.');
        return false;
      }
      return true;
    },
    [notify]
  );

  const updateConfig = useCallback(
    async (patch: Partial<ServerConfig> & { rconPassword?: string }): Promise<boolean> => {
      const res = await fetch('/api/config', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('error', data.error || 'Gagal menyimpan pengaturan.');
        return false;
      }
      notify('ok', 'Pengaturan tersimpan.');
      return true;
    },
    [notify]
  );

  const fetchAgentInfo = useCallback(async (): Promise<{
    baseUrl: string;
    wsEndpoint: string;
    isPrivateDevUrl: boolean;
    pairingToken: string;
    tokenFromEnv: boolean;
  } | null> => {
    const res = await fetch('/api/agent/info', {
      headers: { Authorization: `Bearer ${tokenRef.current}` },
    });
    if (!res.ok) return null;
    return res.json();
  }, []);

  const rotatePairingToken = useCallback(async (): Promise<string | null> => {
    const res = await fetch('/api/agent/rotate-token', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenRef.current}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('error', data.error || 'Gagal memperbarui token pairing.');
      return null;
    }
    notify('ok', 'Token pairing baru telah dibuat. Perbarui skrip di laptop.');
    return data.pairingToken as string;
  }, [notify]);

  const downloadBridgeScript = useCallback(
    async (customBaseUrl?: string) => {
      const qs = customBaseUrl?.trim() ? `?baseUrl=${encodeURIComponent(customBaseUrl.trim())}` : '';
      const res = await fetch(`/api/agent/download${qs}`, {
        headers: { Authorization: `Bearer ${tokenRef.current}` },
      });
      if (!res.ok) {
        notify('error', 'Gagal mengunduh mc-bridge.mjs.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'mc-bridge.mjs';
      a.click();
      URL.revokeObjectURL(url);
      notify('ok', 'File mc-bridge.mjs berhasil diunduh.');
    },
    [notify]
  );

  const clearLocalLogs = useCallback(() => {
    setSnapshot((prev) => (prev ? { ...prev, logs: [] } : prev));
  }, []);

  const updateAlertSettings = useCallback(
    async (patch: Partial<AlertSettings>): Promise<AlertSettings | null> => {
      const res = await fetch('/api/notifications/settings', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify('error', data.error || 'Gagal menyimpan pengaturan notifikasi.');
        return null;
      }
      const next = data.alertSettings as AlertSettings;
      setSnapshot((prev) => (prev ? { ...prev, alertSettings: next } : prev));
      notify('ok', 'Aturan peringatan diperbarui.');
      return next;
    },
    [notify]
  );

  const registerFcmTokenBackend = useCallback(
    async (fcmToken: string): Promise<boolean> => {
      const res = await fetch('/api/notifications/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: JSON.stringify({ token: fcmToken }),
      });
      return res.ok;
    },
    []
  );

  const unregisterFcmTokenBackend = useCallback(async (fcmToken: string): Promise<void> => {
    await fetch('/api/notifications/unregister', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenRef.current}`,
      },
      body: JSON.stringify({ token: fcmToken }),
    }).catch(() => {});
  }, []);

  const fetchNotificationStatus = useCallback(async (): Promise<{
    fcmServerConfigured: boolean;
    registeredDevices: number;
  } | null> => {
    const res = await fetch('/api/notifications/status', {
      headers: { Authorization: `Bearer ${tokenRef.current}` },
    });
    if (!res.ok) return null;
    return res.json();
  }, []);

  const sendTestNotification = useCallback(async (): Promise<void> => {
    const res = await fetch('/api/notifications/test', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenRef.current}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify('error', data.error || 'Gagal mengirim notifikasi uji.');
      return;
    }
    if (data.alert && !seenAlertIdsRef.current.has(data.alert.id)) {
      seenAlertIdsRef.current.add(data.alert.id);
      setLatestAlert(data.alert);
      setSnapshot((prev) =>
        prev && !prev.alerts.some((a) => a.id === data.alert.id)
          ? { ...prev, alerts: [data.alert, ...prev.alerts.slice(0, 39)] }
          : prev
      );
      void showLocalNotification(data.alert.title, data.alert.body, 'minedeck-test');
    }
    const pushedCount = data.push?.sent || 0;
    notify(
      'ok',
      pushedCount > 0
        ? `Notifikasi uji terkirim ke ${pushedCount} perangkat FCM.`
        : 'Notifikasi uji dikirim ke panel ini.'
    );
  }, [notify]);

  return {
    authState,
    envPasscodeActive,
    appUrl,
    snapshot,
    wsConnected,
    toast,
    latestAlert,
    notify,
    fetchSnapshot,
    checkAuthState,
    setupPasscode,
    login,
    logout,
    changePasscode,
    sendAction,
    sendCommand,
    updateConfig,
    fetchAgentInfo,
    rotatePairingToken,
    downloadBridgeScript,
    clearLocalLogs,
    updateAlertSettings,
    registerFcmTokenBackend,
    unregisterFcmTokenBackend,
    fetchNotificationStatus,
    sendTestNotification,
  };
}
