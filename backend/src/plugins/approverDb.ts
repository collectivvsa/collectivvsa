import type { FastifyInstance } from 'fastify';
import { createPool } from '../db/pool.js';

export async function registerApproverDb(app: FastifyInstance, databaseUrl: string): Promise<void> {
  const pool = createPool(databaseUrl);
  app.decorate('approverDb', pool);
  app.addHook('onClose', async () => {
    await pool.end();
  });
}
