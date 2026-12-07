export const HAND_OVER_SPREAD_MS: readonly [number, number] = [2_000, 30_000];
export const HAND_OVER_FALLBACK_MS = 120_000;
export const WAITING_FAST_MS = 15_000;
export const WAITING_FAST_FOR_MS = 10 * 60_000;
export const WAITING_SLOW_MS = 60_000;
export const ARRIVAL_MARGIN_MS = HAND_OVER_SPREAD_MS[1] + WAITING_FAST_MS;

export function nextHandOverDelay(markAt: number | null, now: number, random: number): number {
  if (markAt === null || markAt <= now) return HAND_OVER_FALLBACK_MS;
  const [from, to] = HAND_OVER_SPREAD_MS;
  return markAt - now + from + Math.floor(random * (to - from));
}

export function waitingCheckDelay(waitedMs: number): number {
  return waitedMs < WAITING_FAST_FOR_MS ? WAITING_FAST_MS : WAITING_SLOW_MS;
}

export function expectedArrival(visibleInMs: number | null, now: number): number | null {
  if (visibleInMs === null) return null;
  const at = now + visibleInMs + ARRIVAL_MARGIN_MS;
  return at > now ? at : null;
}

export function notifyKeyArrived(title: string, body: string): void {
  try {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const url = window.location.pathname + window.location.search;
    void navigator.serviceWorker.ready
      .then((registration) => registration.showNotification(title, { body, tag: 'group-key-arrived', icon: '/pwa-192x192.png', badge: '/pwa-64x64.png', data: { url } }))
      .catch(() => undefined);
  } catch {
  }
}
