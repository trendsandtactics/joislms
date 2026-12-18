// JOIS (Junior Odyssey International School) Service Worker
// Features: Offline Caching, Background Sync, Periodic Background Sync, Web Push Notifications

const CACHE_NAME = 'jois-cache-v3';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/privacy-policy.html',
  '/icon-192.png',
  '/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('Pre-caching some assets failed:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET' || event.request.url.includes('/api/')) {
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return networkResponse;
      })
      .catch(async () => {
        const cachedResponse = await caches.match(event.request);
        if (cachedResponse) return cachedResponse;
        if (event.request.headers.get('accept')?.includes('text/html')) {
          return caches.match('/index.html');
        }
      })
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'sync-attendance' || event.tag === 'sync-offline-queue') {
    event.waitUntil(
      (async () => {
        const allClients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
        for (const client of allClients) {
          client.postMessage({
            type: 'SYNC_COMPLETED',
            tag: event.tag,
            timestamp: new Date().toISOString()
          });
        }
      })()
    );
  }
});

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'daily-timetable-sync' || event.tag === 'sync-announcements') {
    event.waitUntil(
      (async () => {
        try {
          const response = await fetch('/widgets/schedule-data.json?t=' + Date.now());
          if (response.ok) {
            const cache = await caches.open(CACHE_NAME);
            await cache.put('/widgets/schedule-data.json', response);
          }
        } catch (err) {
          console.warn('[Service Worker] Periodic sync fetch failed:', err);
        }
      })()
    );
  }
});

self.addEventListener('push', (event) => {
  let data = {
    title: 'JOIS Notification',
    body: 'New update available from Junior Odyssey International School',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: 'jois-notification',
    url: '/'
  };

  if (event.data) {
    try {
      data = Object.assign({}, data, event.data.json());
    } catch (e) {
      data.body = event.data.text();
    }
  }

  const notificationOptions = {
    body: data.body,
    icon: data.icon || '/icon-192.png',
    badge: data.badge || '/icon-192.png',
    tag: data.tag || data.fingerprint || 'jois-notification',
    renotify: true,
    vibrate: [100, 50, 100],
    data: {
      url: data.url || '/',
      view: data.view || null,
      category: data.category || null,
      senderId: data.senderId || null,
      senderName: data.senderName || null,
      senderRole: data.senderRole || null,
      fingerprint: data.fingerprint || null
    },
    actions: [
      { action: 'open', title: 'Open JOIS' },
      { action: 'dismiss', title: 'Dismiss' }
    ]
  };

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      const hasFocusedClient = clientList.some((c) => c.focused && c.visibilityState === 'visible');
      for (const client of clientList) {
        client.postMessage({ type: 'PUSH_RECEIVED', payload: data });
      }
      const isTest = typeof data.tag === 'string' && data.tag.startsWith('jois-test-');
      if (hasFocusedClient && !isTest) {
        return undefined;
      }
      return self.registration.showNotification(data.title, notificationOptions);
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;

  const noteData = event.notification.data || {};
  const rawUrl = noteData.url || '/';
  let targetUrl = '/';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin) {
      targetUrl = parsed.pathname + parsed.search + parsed.hash;
    }
  } catch {
    targetUrl = '/';
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({ type: 'NOTIFICATION_CLICKED', payload: noteData });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
