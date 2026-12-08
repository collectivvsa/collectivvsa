// The web server's database pool, under the restricted role its own connection names, closed with the
// server.
import type { FastifyInstance } from 'fastify';
import { createPool } from '../db/pool.js';

export async function registerDb(app: FastifyInstance, databaseUrl: string): Promise<void> {
  const pool = createPool(databaseUrl);
  app.decorate('db', pool);
  app.addHook('onClose', async () => {
    await pool.end();
  });
}
