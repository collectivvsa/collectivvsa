// Sends email through Amazon SES, with a 20-second deadline on every send. A failed send reports only
// the error name and HTTP status, never the address.
import type { Config } from '../config.js';
import { digestEmailBody, operatorNoticeEmail, seatRequestEmail, type EmailSender, type OperatorNotice, type SeatRequestNotice } from './emailSender.js';
import type { Locale } from '../i18n/locale.js';
import { email } from '../i18n/en.js';

export interface SesTransport {
  sendEmail(input: { from: string; to: string; subject: string; text: string }): Promise<void>;
}

const SEND_DEADLINE_MS = 20_000;

async function withDeadline<T>(op: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      op,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`SES send failed: timeout after ${SEND_DEADLINE_MS}ms`)), SEND_DEADLINE_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function createRealSesTransport(region: string): Promise<SesTransport> {
  const { SESv2Client, SendEmailCommand } = await import('@aws-sdk/client-sesv2');
  const client = new SESv2Client({ region });
  return {
    async sendEmail({ from, to, subject, text }) {
      try {
        await client.send(
          new SendEmailCommand({
            FromEmailAddress: from,
            Destination: { ToAddresses: [to] },
            Content: { Simple: { Subject: { Data: subject }, Body: { Text: { Data: text } } } },
          }),
          { abortSignal: AbortSignal.timeout(SEND_DEADLINE_MS) },
        );
      } catch (err) {
        const name = (err as { name?: string } | null | undefined)?.name ?? 'SESError';
        const status = (err as { $metadata?: { httpStatusCode?: number } } | null | undefined)?.$metadata?.httpStatusCode;
        throw new Error(`SES send failed: ${name}${status ? ` (${status})` : ''}`);
      }
    },
  };
}

export class SesEmailSender implements EmailSender {
  private readonly from: string;
  private readonly region: string;
  private transport: SesTransport | null;

  constructor(config: Config, transport?: SesTransport) {
    if (!config.ses) {
      throw new Error('SES not configured — set SES_FROM + AWS_REGION (or SES_REGION); see .env.example.');
    }
    this.from = config.ses.from;
    this.region = config.ses.region;
    this.transport = transport ?? null;
  }

  private async getTransport(): Promise<SesTransport> {
    if (!this.transport) this.transport = await createRealSesTransport(this.region);
    return this.transport;
  }

  // Sign-in codes, reset and rejoin links and the rejoin notice are written in English. A notification
  // email has an English subject over a body in the recipient's language. The seat notice and an
  // operator's notice are all in the recipient's language.
  async sendVerificationCode(params: { to: string; code: string }): Promise<void> {
    const transport = await this.getTransport();
    await withDeadline(transport.sendEmail({
      from: this.from,
      to: params.to,
      subject: email.verificationCode.subject,
      text: email.verificationCode.text(params.code),
    }));
  }

  async sendNotificationDigest(params: { to: string; message: string; locale: Locale }): Promise<void> {
    const transport = await this.getTransport();
    await withDeadline(transport.sendEmail({
      from: this.from,
      to: params.to,
      subject: email.notificationDigest.subject,
      text: digestEmailBody(params.message, params.locale),
    }));
  }

  async sendRecoveryLink(params: { to: string; url: string }): Promise<void> {
    const transport = await this.getTransport();
    await withDeadline(transport.sendEmail({
      from: this.from,
      to: params.to,
      subject: email.recoveryLink.subject,
      text: email.recoveryLink.text(params.url),
    }));
  }

  async sendReturnLink(params: { to: string; url: string; waitDays: number }): Promise<void> {
    const transport = await this.getTransport();
    await withDeadline(transport.sendEmail({
      from: this.from,
      to: params.to,
      subject: email.returnLink.subject,
      text: email.returnLink.text(params.url, params.waitDays),
    }));
  }

  async sendReturnNotice(params: { to: string }): Promise<void> {
    const transport = await this.getTransport();
    await withDeadline(transport.sendEmail({
      from: this.from,
      to: params.to,
      subject: email.returnNotice.subject,
      text: email.returnNotice.text(),
    }));
  }

  async sendSeatRequestNotice(params: SeatRequestNotice): Promise<void> {
    const transport = await this.getTransport();
    const { subject, text } = seatRequestEmail(params);
    await withDeadline(transport.sendEmail({ from: this.from, to: params.to, subject, text }));
  }

  async sendOperatorNotice(params: OperatorNotice): Promise<void> {
    const transport = await this.getTransport();
    const { subject, text } = operatorNoticeEmail(params);
    await withDeadline(transport.sendEmail({ from: this.from, to: params.to, subject, text }));
  }
}
