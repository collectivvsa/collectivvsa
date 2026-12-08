// Web Push: fetches the server's public key, saves or removes this device's push subscription with its
// interface language, and asks for a test notification.
import type { Fetcher } from './client';

export function getVapidPublicKey(fetcher: Fetcher): Promise<string | null> {
  return fetcher<{ publicKey: string | null }>('/push/public-key').then((r) => r.publicKey);
}

export function savePushSubscription(
  fetcher: Fetcher,
  subscription: PushSubscriptionJSON,
  lang?: string,
): Promise<void> {
  return fetcher('/push/subscriptions', { body: lang ? { subscription, lang } : { subscription } });
}

export function sendTestPush(fetcher: Fetcher, endpoint: string): Promise<void> {
  return fetcher('/push/test', { body: { endpoint } });
}

export function deletePushSubscription(fetcher: Fetcher, endpoint: string): Promise<void> {
  return fetcher('/push/subscriptions/delete', { body: { endpoint } });
}
