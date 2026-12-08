// Web Push delivery, signed with the notification sender's VAPID key. A push carries a title, a short
// text and an in-app path, encrypted for the receiving device as Web Push requires.
import webpush from 'web-push';
import type { Config, WebPushConfig } from '../config.js';
import { isAllowedPushEndpoint } from '../push/endpointGuard.js';

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export type PushSendResult = 'sent' | 'gone';

export interface PushSender {
  sendNotification(params: { subscription: PushSubscriptionData; payload: PushPayload }): Promise<PushSendResult>;
}

// A stored endpoint is checked against the allowed push services again before each send. One that
// fails, or that the push service reports gone, is reported for removal. Each send gives up after 10
// seconds.
export function createWebPushSender(cfg: WebPushConfig & { privateKey: string }): PushSender {
  webpush.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  return {
    async sendNotification({ subscription, payload }): Promise<PushSendResult> {
      if (!isAllowedPushEndpoint(subscription.endpoint)) {
        return 'gone';
      }
      try {
        await webpush.sendNotification(subscription, JSON.stringify(payload), { timeout: 10_000 });
        return 'sent';
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) return 'gone';
        throw err;
      }
    },
  };
}

// For development: prints the title, the text and the start of the endpoint. In production without a
// signing key, every push is refused.
export class ConsolePushSender implements PushSender {
  async sendNotification({ subscription, payload }: { subscription: PushSubscriptionData; payload: PushPayload }): Promise<PushSendResult> {
    console.log(`[dev push] ${payload.title}: ${payload.body} -> ${subscription.endpoint.slice(0, 48)}…`);
    return 'sent';
  }
}

export class UnconfiguredPushSender implements PushSender {
  async sendNotification(): Promise<PushSendResult> {
    throw new Error('Web Push is not configured (WEB_PUSH_VAPID_* env) — push recipient skipped.');
  }
}

export function createPushSender(config: Config): PushSender {
  if (config.webPush?.privateKey) {
    return createWebPushSender({ ...config.webPush, privateKey: config.webPush.privateKey });
  }
  if (config.isProduction) return new UnconfiguredPushSender();
  return new ConsolePushSender();
}
