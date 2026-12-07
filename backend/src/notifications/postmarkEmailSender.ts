import type { Config } from '../config.js';
import {
  digestEmailBody,
  EmailSendError,
  INACTIVE_RECIPIENT_ERROR_CODE,
  seatRequestEmail,
  type EmailSender,
  type SeatRequestNotice,
} from './emailSender.js';
import type { Locale } from '../i18n/locale.js';
import { email } from '../i18n/en.js';

const POSTMARK_URL = 'https://api.postmarkapp.com/email';
const SEND_TIMEOUT_MS = 10_000;

export class PostmarkEmailSender implements EmailSender {
  private readonly token: string;
  private readonly from: string;
  private readonly transactionalStream: string;
  private readonly broadcastStream: string;
  private readonly fetchFn: typeof fetch;

  constructor(config: Config, fetchFn: typeof fetch = fetch) {
    if (!config.postmark) {
      throw new Error('Postmark not configured — set POSTMARK_SERVER_TOKEN + POSTMARK_FROM (see .env.example).');
    }
    this.token = config.postmark.serverToken;
    this.from = config.postmark.from;
    this.transactionalStream = config.postmark.messageStream;
    this.broadcastStream = config.postmark.broadcastStream;
    this.fetchFn = fetchFn;
  }

  private async send(to: string, subject: string, textBody: string, stream: string): Promise<void> {
    const res = await this.fetchFn(POSTMARK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Postmark-Server-Token': this.token,
      },
      body: JSON.stringify({ From: this.from, To: to, Subject: subject, TextBody: textBody, MessageStream: stream }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      let code: number | undefined;
      try {
        code = (JSON.parse(await res.text()) as { ErrorCode?: number }).ErrorCode;
      } catch {
      }
      throw new EmailSendError(
        `Postmark send failed (HTTP ${res.status}${code != null ? `, ErrorCode ${code}` : ''})`,
        code,
        code === INACTIVE_RECIPIENT_ERROR_CODE,
      );
    }
  }

  async sendVerificationCode(params: { to: string; code: string }): Promise<void> {
    await this.send(
      params.to,
      email.verificationCode.subject,
      email.verificationCode.text(params.code),
      this.transactionalStream,
    );
  }

  async sendNotificationDigest(params: { to: string; message: string; locale: Locale }): Promise<void> {
    await this.send(
      params.to,
      email.notificationDigest.subject,
      digestEmailBody(params.message, params.locale),
      this.broadcastStream,
    );
  }

  async sendRecoveryLink(params: { to: string; url: string }): Promise<void> {
    await this.send(
      params.to,
      email.recoveryLink.subject,
      email.recoveryLink.text(params.url),
      this.transactionalStream,
    );
  }

  async sendReturnLink(params: { to: string; url: string; waitDays: number }): Promise<void> {
    await this.send(
      params.to,
      email.returnLink.subject,
      email.returnLink.text(params.url, params.waitDays),
      this.transactionalStream,
    );
  }

  async sendReturnNotice(params: { to: string }): Promise<void> {
    await this.send(params.to, email.returnNotice.subject, email.returnNotice.text(), this.transactionalStream);
  }

  async sendSeatRequestNotice(params: SeatRequestNotice): Promise<void> {
    const { subject, text } = seatRequestEmail(params);
    await this.send(params.to, subject, text, this.transactionalStream);
  }
}
