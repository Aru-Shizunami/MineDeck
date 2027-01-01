/* eslint-disable no-undef */
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js');

// Public Firebase web configuration matching firebase-applet-config.json
firebase.initializeApp({
  apiKey: 'AIzaSyAkWzYTZCHnaUqrjpy84bQZ7pnZnNRQYvA',
  authDomain: 'trim-buttress-43zd3.firebaseapp.com',
  projectId: 'trim-buttress-43zd3',
  storageBucket: 'trim-buttress-43zd3.firebasestorage.app',
  messagingSenderId: '475655288998',
  appId: '1:475655288998:web:9745965137278000e41c67',
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage((payload) => {
  const title = payload?.notification?.title || payload?.data?.title || 'Peringatan MineDeck';
  const body = payload?.notification?.body || payload?.data?.body || 'Ada pembaruan penting dari server Minecraft Anda.';
  const tag = payload?.data?.category ? `minedeck-${payload.data.category}` : 'minedeck-alert';

  self.registration.showNotification(title, {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag,
    renotify: true,
    vibrate: [180, 90, 180],
    data: {
      url: payload?.data?.url || '/',
    },
  });
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.focus();
          return client;
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
