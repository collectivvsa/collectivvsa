/// <reference lib="webworker" />
import { precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkOnly } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { drainCheckinQueueInBackground } from './backgroundCheckinSync';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

interface SyncEvent extends ExtendableEvent {
  readonly tag: string;
}

precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
  ({ url }) => url.origin !== self.location.origin,
  new NetworkOnly(),
);

registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin && request.destination === 'image' && url.pathname.startsWith('/tutorial/'),
  new CacheFirst({
    cacheName: 'tutorial-shots',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 30,
        maxAgeSeconds: 30 * 24 * 60 * 60,
        purgeOnQuotaError: true,
      }),
    ],
  }),
);

self.skipWaiting();
self.addEventListener('activate', () => {
  void self.clients.claim();
});

self.addEventListener('sync', (event) => {
  const syncEvent = event as SyncEvent;
  if (syncEvent.tag === 'checkin-sync') {
    syncEvent.waitUntil(drainCheckinQueueInBackground());
  }
});

interface PushPayload {
  title: string;
  body: string;
  url: string;
}

self.addEventListener('push', (event) => {
  const payload: PushPayload = { title: 'CollectivvsA', body: 'You have a new notification.', url: '/' };
  try {
    if (event.data) Object.assign(payload, event.data.json() as Partial<PushPayload>);
  } catch {
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-64x64.png',
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string } | null)?.url ?? '/';
  event.waitUntil(
    (async () => {
      const windows = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) as readonly WindowClient[];
      const existing = windows[0];
      if (existing) {
        await existing.focus();
        try {
          await existing.navigate(url);
        } catch {
        }
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
