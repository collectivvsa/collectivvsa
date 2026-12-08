// The operator console's database pool, under the operator role, registered only when the console is
// configured.
import type { FastifyInstance } from 'fastify';
import { createPool } from '../db/pool.js';

export async function registerAdminDb(app: FastifyInstance, databaseUrl: string): Promise<void> {
  const pool = createPool(databaseUrl);
  app.decorate('adminDb', pool);
  app.addHook('onClose', async () => {
    await pool.end();
  });
}
