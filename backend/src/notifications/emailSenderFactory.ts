// Picks the email provider for a process: Postmark, Amazon SES, or the development console. The web
// server and the notification sender each choose their own.
import type { Redis } from 'ioredis';
import type { Config, EmailProvider } from '../config.js';
import { createConsoleEmailSender, type EmailSender } from './emailSender.js';

export async function createEmailSender(config: Config, provider: EmailProvider, redis?: Redis): Promise<EmailSender> {
  switch (provider) {
    case 'postmark': {
      const { PostmarkEmailSender } = await import('./postmarkEmailSender.js');
      return new PostmarkEmailSender(config);
    }
    case 'ses': {
      const { SesEmailSender } = await import('./sesEmailSender.js');
      return new SesEmailSender(config);
    }
    case 'console':
    default:
      return createConsoleEmailSender(config, redis);
  }
}
