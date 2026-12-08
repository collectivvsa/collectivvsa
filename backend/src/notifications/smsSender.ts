// There is no SMS delivery. In production every SMS send is refused, and in development the message
// is printed instead.
import type { Config, SmsProvider } from '../config.js';

export interface SmsSender {
  sendNotificationDigest(params: { to: string; message: string }): Promise<void>;
}

export class ConsoleSmsSender implements SmsSender {
  async sendNotificationDigest(params: { to: string; message: string }): Promise<void> {
    console.log(`[dev sms] notification digest for ${params.to}: ${params.message}`);
  }
}

export class UnconfiguredSmsSender implements SmsSender {
  async sendNotificationDigest(): Promise<void> {
    throw new Error('No SMS provider is configured (SmsSender is unimplemented) — SMS recipient skipped.');
  }
}

export const IMPLEMENTED_SMS_PROVIDERS: readonly SmsProvider[] = [];

export function createSmsSender(config: Config): SmsSender {
  if (!config.isProduction) return new ConsoleSmsSender();
  return new UnconfiguredSmsSender();
}
