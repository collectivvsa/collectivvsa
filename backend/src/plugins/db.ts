import type { FastifyInstance } from 'fastify';
import { createPool } from '../db/pool.js';

export async function registerDb(app: FastifyInstance, databaseUrl: string): Promise<void> {
  const pool = createPool(databaseUrl);
  app.decorate('db', pool);
  app.addHook('onClose', async () => {
    await pool.end();
  });
}
