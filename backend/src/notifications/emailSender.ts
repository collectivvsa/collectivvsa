// The email interface: sign-in codes, notification emails, reset and rejoin links, the rejoin notice, the
// organizer's seat notice and operators' own notices. Every provider sends the same text.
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
  sendOperatorNotice(params: OperatorNotice): Promise<void>;
}

export interface OperatorCaseCounts {
  contactWaiting: number;
  contactNew: number;
  reportsOpen: number;
  reportsNew: number;
}

export interface ProfessionalCaseCounts {
  waiting: number;
  begun: number;
}

export type OperatorNotice =
  | { to: string; locale: Locale; kind: 'contact_us' | 'report' | 'professional'; consoleUrl: string | null }
  | { to: string; locale: Locale; kind: 'summary'; counts: OperatorCaseCounts; consoleUrl: string | null }
  | { to: string; locale: Locale; kind: 'professional_summary'; counts: ProfessionalCaseCounts; consoleUrl: string | null };

export type SeatRequestNotice =
  | { to: string; locale: Locale; stage: 'requested'; windowDays: number }
  | {
      to: string;
      locale: Locale;
      stage: 'approved';
      eligibleAt: Date | null;
    };

// The organizer's seat notice, in the recipient's language. It has no opt-out footer, since it goes to
// their stored address whether or not updates are on.
export function seatRequestEmail(notice: SeatRequestNotice): { subject: string; text: string } {
  const copy = copyFor(notice.locale).email;
  if (notice.stage === 'requested') {
    return { subject: copy.seatRequested.subject, text: copy.seatRequested.text(notice.windowDays) };
  }
  const when = notice.eligibleAt ? formatNoticeDate(notice.eligibleAt, notice.locale) : null;
  return { subject: copy.seatApproved.subject, text: copy.seatApproved.text(when) };
}

// An operator's notice: that a member's conversation is waiting or a post was reported, or the daily
// summary's four numbers, with the console's address where one is set. A labor organizer's: that a
// conversation with them is waiting, or their summary's two numbers. Nothing about any group, member or post.
export function operatorNoticeEmail(notice: OperatorNotice): { subject: string; text: string } {
  const copy = copyFor(notice.locale).email.operatorNotice;
  const theirs = notice.kind === 'professional' || notice.kind === 'professional_summary';
  const [open, openAt] = theirs ? [copy.professionalOpen, copy.professionalOpenAt] : [copy.open, copy.openAt];
  const wayIn = notice.consoleUrl ? openAt(notice.consoleUrl) : open;
  let body: { subject: string; line: string };
  if (notice.kind === 'summary') {
    const c = notice.counts;
    body = { subject: copy.summarySubject, line: copy.summaryText(c.contactWaiting, c.contactNew, c.reportsOpen, c.reportsNew) };
  } else if (notice.kind === 'professional_summary') {
    body = { subject: copy.summarySubject, line: copy.professionalSummaryText(notice.counts.waiting, notice.counts.begun) };
  } else if (notice.kind === 'contact_us') {
    body = { subject: copy.contactUsSubject, line: copy.contactUsText };
  } else if (notice.kind === 'professional') {
    body = { subject: copy.professionalSubject, line: copy.professionalText };
  } else {
    body = { subject: copy.reportSubject, line: copy.reportText };
  }
  return { subject: body.subject, text: `${body.line}\n\n${wayIn}\n\n${copy.footer}` };
}

const BLANK_LINE = '\n\n';

// A failed send carries the provider's error code, and whether the provider has stopped delivering to
// that address for good.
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

// A notification email is the rendered message followed by the opt-out footer, in the recipient's
// language.
export function digestEmailBody(message: string, locale: Locale): string {
  return message + BLANK_LINE + copyFor(locale).digest.emailFooter;
}

export const devEmailCodeKey = (to: string): string => `dev:email-code:${to.toLowerCase()}`;
const DEV_EMAIL_CODE_TTL_SECONDS = 10 * 60;

// For development: prints each message, address and code included, to the console, and when given
// Redis keeps the last code per address there for ten minutes. It refuses to run in production.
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

  async sendOperatorNotice(params: OperatorNotice): Promise<void> {
    const { subject, text } = operatorNoticeEmail(params);
    console.log(`[dev email] operator notice (${params.kind}) for ${params.to}: ${subject}\n${text}`);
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
