// The service worker: keeps the app's built files for offline use, sends the offline check-in queue on a
// background sync, and shows push notifications. It never caches the API's responses.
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

// The app's own built files are stored in the browser's cache and served from it.
precacheAndRoute(self.__WB_MANIFEST);

// Every request to another origin, such as the API, goes to the network and is never stored in the cache.
registerRoute(
  ({ url }) => url.origin !== self.location.origin,
  new NetworkOnly(),
);

// The tutorial's pictures are cached when first viewed, at most 30 of them, each for at most 30 days.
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

// Shows each push with the title, text and link its payload carries, or a generic line when the payload is
// missing or unreadable. A tap focuses an open app window and opens the link there.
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
