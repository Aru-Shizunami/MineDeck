import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { getToken, onMessage } from 'firebase/messaging';
import type { User } from 'firebase/auth';
import {
  db,
  getFirebaseMessaging,
  handleFirestoreError,
  OperationType,
} from '../firebase.ts';
import type { AlertSettings, ServerAlert } from '../types.ts';

export interface StoredDeviceToken {
  id: string;
  token: string;
  deviceLabel: string;
  platform: 'android' | 'ios' | 'desktop' | 'web';
  enabled: boolean;
}

export interface StoredAlertItem {
  id: string;
  category: ServerAlert['category'];
  severity: ServerAlert['severity'];
  title: string;
  body: string;
  read: boolean;
  ts: number;
}

export function detectDeviceInfo(): {
  label: string;
  platform: 'android' | 'ios' | 'desktop' | 'web';
} {
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return { label: 'HP Android', platform: 'android' };
  if (/iphone|ipad|ipod/i.test(ua)) return { label: 'iPhone / iPad', platform: 'ios' };
  if (/windows|macintosh|linux/i.test(ua)) return { label: 'Browser Desktop', platform: 'desktop' };
  return { label: 'Perangkat Web', platform: 'web' };
}

export async function registerMessagingServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
      scope: '/',
    });
  } catch {
    return null;
  }
}

export async function showLocalNotification(title: string, body: string, tag?: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker?.getRegistration('/firebase-messaging-sw.js');
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag: tag || 'minedeck-alert',
      });
      return true;
    }
    new Notification(title, { body, icon: '/pwa-192x192.png', tag: tag || 'minedeck-alert' });
    return true;
  } catch {
    return false;
  }
}

export async function requestFcmToken(): Promise<{ token: string | null; reason?: string }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { token: null, reason: 'Browser ini tidak mendukung Web Push Notification.' };
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return { token: null, reason: 'Izin notifikasi ditolak di pengaturan browser/HP Anda.' };
  }

  const swReg = await registerMessagingServiceWorker();
  const vapidKey = (import.meta.env.VITE_FCM_VAPID_KEY || '').trim();
  if (!vapidKey) {
    return {
      token: null,
      reason: 'Izin notifikasi aktif untuk peringatan real-time. Untuk token FCM latar belakang, tambahkan VITE_FCM_VAPID_KEY dari Firebase Console.',
    };
  }

  const messaging = await getFirebaseMessaging();
  if (!messaging) {
    return { token: null, reason: 'Firebase Cloud Messaging tidak didukung di browser ini.' };
  }

  try {
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swReg || undefined,
    });
    if (!token) {
      return { token: null, reason: 'Tidak dapat memperoleh token FCM dari perangkat.' };
    }
    return { token };
  } catch (err) {
    return {
      token: null,
      reason: err instanceof Error ? err.message : 'Gagal membuat token FCM.',
    };
  }
}

export async function subscribeForegroundMessages(
  callback: (title: string, body: string, category?: string) => void
): Promise<() => void> {
  const messaging = await getFirebaseMessaging();
  if (!messaging) return () => {};
  return onMessage(messaging, (payload) => {
    const title = payload.notification?.title || payload.data?.title || 'Peringatan MineDeck';
    const body = payload.notification?.body || payload.data?.body || 'Pembaruan server Minecraft.';
    callback(title, body, payload.data?.category);
  });
}

function makeDocId(prefix: string, input: string): string {
  const safe = input.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'item';
  return `${prefix}_${safe}`;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const existing = await getDoc(ref);
    const displayName = (user.displayName || user.email || 'Admin MineDeck').slice(0, 100);
    if (!existing.exists()) {
      await setDoc(ref, {
        ownerId: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadAlertSettings(uid: string): Promise<AlertSettings | null> {
  const path = `users/${uid}/settings/alerts`;
  try {
    const snap = await getDoc(doc(db, 'users', uid, 'settings', 'alerts'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      notifyOffline: Boolean(data.notifyOffline),
      notifyHighCpu: Boolean(data.notifyHighCpu),
      cpuThreshold: Number(data.cpuThreshold) || 85,
      notifyHighRam: Boolean(data.notifyHighRam),
      ramThreshold: Number(data.ramThreshold) || 85,
      notifyErrors: Boolean(data.notifyErrors),
      notifyPlayerEvents: Boolean(data.notifyPlayerEvents),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveAlertSettings(uid: string, settings: AlertSettings): Promise<void> {
  const path = `users/${uid}/settings/alerts`;
  try {
    const ref = doc(db, 'users', uid, 'settings', 'alerts');
    const existing = await getDoc(ref);
    const payload = {
      ownerId: uid,
      notifyOffline: Boolean(settings.notifyOffline),
      notifyHighCpu: Boolean(settings.notifyHighCpu),
      cpuThreshold: Math.max(50, Math.min(99, Math.round(settings.cpuThreshold))),
      notifyHighRam: Boolean(settings.notifyHighRam),
      ramThreshold: Math.max(50, Math.min(99, Math.round(settings.ramThreshold))),
      notifyErrors: Boolean(settings.notifyErrors),
      notifyPlayerEvents: Boolean(settings.notifyPlayerEvents),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(ref, {
        notifyOffline: payload.notifyOffline,
        notifyHighCpu: payload.notifyHighCpu,
        cpuThreshold: payload.cpuThreshold,
        notifyHighRam: payload.notifyHighRam,
        ramThreshold: payload.ramThreshold,
        notifyErrors: payload.notifyErrors,
        notifyPlayerEvents: payload.notifyPlayerEvents,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function listDeviceTokens(uid: string): Promise<StoredDeviceToken[]> {
  const path = `users/${uid}/fcmTokens`;
  try {
    const q = query(
      collection(db, 'users', uid, 'fcmTokens'),
      where('ownerId', '==', uid),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        token: String(data.token || ''),
        deviceLabel: String(data.deviceLabel || 'Perangkat'),
        platform: (data.platform || 'web') as StoredDeviceToken['platform'],
        enabled: Boolean(data.enabled),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveDeviceToken(
  uid: string,
  token: string,
  deviceLabel: string,
  platform: 'android' | 'ios' | 'desktop' | 'web'
): Promise<string> {
  const id = makeDocId('dev', token.slice(-24));
  const path = `users/${uid}/fcmTokens/${id}`;
  try {
    const ref = doc(db, 'users', uid, 'fcmTokens', id);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        token: token.slice(0, 512),
        deviceLabel: deviceLabel.slice(0, 80),
        platform,
        enabled: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        token: token.slice(0, 512),
        deviceLabel: deviceLabel.slice(0, 80),
        platform,
        enabled: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function removeDeviceToken(uid: string, tokenId: string): Promise<void> {
  const path = `users/${uid}/fcmTokens/${tokenId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'fcmTokens', tokenId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function persistAlertRecord(uid: string, alert: ServerAlert): Promise<void> {
  const safeId = makeDocId('al', alert.id);
  const path = `users/${uid}/alerts/${safeId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'alerts', safeId), {
      ownerId: uid,
      category: alert.category,
      severity: alert.severity,
      title: alert.title.slice(0, 120),
      body: alert.body.slice(0, 400),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listAlertHistory(uid: string): Promise<StoredAlertItem[]> {
  const path = `users/${uid}/alerts`;
  try {
    const q = query(
      collection(db, 'users', uid, 'alerts'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const createdAt = data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now();
      return {
        id: d.id,
        category: data.category,
        severity: data.severity,
        title: String(data.title || ''),
        body: String(data.body || ''),
        read: Boolean(data.read),
        ts: createdAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function markAlertRead(uid: string, alertId: string): Promise<void> {
  const path = `users/${uid}/alerts/${alertId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'alerts', alertId), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
