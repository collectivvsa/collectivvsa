import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { createKeyManager } from '../secrets/keyManagerFactory.js';

export async function registerKeyManager(app: FastifyInstance, config: Config): Promise<void> {
  app.decorate('keyManager', await createKeyManager(app.db, config, 'api'));
}
