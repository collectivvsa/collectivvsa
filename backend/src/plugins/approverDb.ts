// The pool for approving legal requests, under a role that can only read the list of approvers and record
// an approval. It cannot export, read content or place a legal hold.
import type { FastifyInstance } from 'fastify';
import { createPool } from '../db/pool.js';

export async function registerApproverDb(app: FastifyInstance, databaseUrl: string): Promise<void> {
  const pool = createPool(databaseUrl);
  app.decorate('approverDb', pool);
  app.addHook('onClose', async () => {
    await pool.end();
  });
}
