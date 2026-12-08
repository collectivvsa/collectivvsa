// The mail sender the web server uses for sign-in codes and other transactional mail.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { createEmailSender } from '../notifications/emailSenderFactory.js';

export async function registerEmailSender(app: FastifyInstance, config: Config): Promise<void> {
  app.decorate('emailSender', await createEmailSender(config, config.emailProvider, app.redis));
}
