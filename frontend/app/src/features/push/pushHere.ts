// Whether this browser receives the app's push notifications, and turning them off here: the browser's
// subscription first, then the server's record of it.
import { deletePushSubscription } from '../../api/push';
import type { Fetcher } from '../../api/client';

const LOOK_MS = 1_500;
const END_MS = 6_000;

function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('push_timeout')), ms);
    work.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}

async function subscriptionHere(): Promise<PushSubscription | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager?.getSubscription()) ?? null;
}

export async function pushIsOnHere(): Promise<boolean> {
  try {
    return (await within(subscriptionHere(), LOOK_MS)) !== null;
  } catch {
    return false;
  }
}

export async function turnPushOffHere(fetcher: Fetcher): Promise<void> {
  const subscription = await within(subscriptionHere(), LOOK_MS);
  if (!subscription) return;
  const { endpoint } = subscription;
  if (!(await within(subscription.unsubscribe(), END_MS))) throw new Error('push_still_on');
  await within(deletePushSubscription(fetcher, endpoint), END_MS).catch(() => undefined);
}
