import type { Redis } from 'ioredis';
import type { Config } from '../config.js';
import { copyFor, type Locale } from '../i18n/locale.js';
import { formatNoticeDate } from '../i18n/dates.js';

export interface EmailSender {
  sendVerificationCode(params: { to: string; code: string }): Promise<void>;
  sendNotificationDigest(params: { to: string; message: string; locale: Locale }): Promise<void>;
  sendRecoveryLink(params: { to: string; url: string }): Promise<void>;
  sendReturnLink(params: { to: string; url: string; waitDays: number }): Promise<void>;
  sendReturnNotice(params: { to: string }): Promise<void>;
  sendSeatRequestNotice(params: SeatRequestNotice): Promise<void>;
}

export type SeatRequestNotice =
  | { to: string; locale: Locale; stage: 'requested'; windowDays: number }
  | {
      to: string;
      locale: Locale;
      stage: 'approved';
      eligibleAt: Date | null;
    };

export function seatRequestEmail(notice: SeatRequestNotice): { subject: string; text: string } {
  const copy = copyFor(notice.locale).email;
  if (notice.stage === 'requested') {
    return { subject: copy.seatRequested.subject, text: copy.seatRequested.text(notice.windowDays) };
  }
  const when = notice.eligibleAt ? formatNoticeDate(notice.eligibleAt, notice.locale) : null;
  return { subject: copy.seatApproved.subject, text: copy.seatApproved.text(when) };
}

const BLANK_LINE = '\n\n';

export const INACTIVE_RECIPIENT_ERROR_CODE = 406;

export class EmailSendError extends Error {
  constructor(
    message: string,
    readonly providerErrorCode: number | undefined,
    readonly recipientInactive: boolean,
  ) {
    super(message);
    this.name = 'EmailSendError';
  }
}

export function digestEmailBody(message: string, locale: Locale): string {
  return message + BLANK_LINE + copyFor(locale).digest.emailFooter;
}

export const devEmailCodeKey = (to: string): string => `dev:email-code:${to.toLowerCase()}`;
const DEV_EMAIL_CODE_TTL_SECONDS = 10 * 60;

export class ConsoleEmailSender implements EmailSender {
  constructor(private readonly redis?: Redis) {}

  async sendVerificationCode(params: { to: string; code: string }): Promise<void> {
    console.log(`[dev email] verification code for ${params.to}: ${params.code}`);
    if (this.redis) {
      await this.redis.set(devEmailCodeKey(params.to), params.code, 'EX', DEV_EMAIL_CODE_TTL_SECONDS);
    }
  }

  async sendNotificationDigest(params: { to: string; message: string; locale: Locale }): Promise<void> {
    console.log(`[dev email] notification digest for ${params.to}: ${digestEmailBody(params.message, params.locale)}`);
  }

  async sendRecoveryLink(params: { to: string; url: string }): Promise<void> {
    console.log(`[dev email] recovery link for ${params.to}: ${params.url}`);
  }

  async sendReturnLink(params: { to: string; url: string; waitDays: number }): Promise<void> {
    console.log(`[dev email] rejoin link for ${params.to}: ${params.url}`);
  }

  async sendReturnNotice(params: { to: string }): Promise<void> {
    console.log(`[dev email] old organizer key used, notice for ${params.to}`);
  }

  async sendSeatRequestNotice(params: SeatRequestNotice): Promise<void> {
    const { subject, text } = seatRequestEmail(params);
    console.log(`[dev email] organizer seat notice (${params.stage}) for ${params.to}: ${subject}\n${text}`);
  }
}

export function createConsoleEmailSender(config: Config, redis?: Redis): ConsoleEmailSender {
  if (config.isProduction) {
    throw new Error(
      'ConsoleEmailSender must never run in production — wire up a real EmailSender (Postmark/SendGrid).',
    );
  }
  return new ConsoleEmailSender(redis);
}
