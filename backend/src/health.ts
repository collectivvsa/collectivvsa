// Health checks: /livez answers while the process runs, and /readyz and /healthz also check the database
// and Redis. They return no member data. And /robots.txt, the rules for crawlers.
import type { FastifyInstance } from 'fastify';
import { HEALTH_CHECK_MS, settleWithin } from './lib/timeLimits.js';

export const API_ROBOTS = 'User-agent: *\nDisallow: /\n';

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
  // The rules for crawlers on the server's own address: nothing here is for them.
  app.get('/robots.txt', async (_req, reply) => {
    reply.type('text/plain; charset=utf-8');
    return API_ROBOTS;
  });

  app.get('/livez', async (_req, reply) => {
    reply.code(200);
    return { status: 'ok' };
  });

  const readiness = async (_req: unknown, reply: { code: (n: number) => void }) => {
    const [db, redis] = await Promise.all([
      settleWithin(app.db.query('select 1'), HEALTH_CHECK_MS),
      settleWithin(app.redis.ping(), HEALTH_CHECK_MS),
    ]);
    const ok = db === 'fulfilled' && redis === 'fulfilled';
    reply.code(ok ? 200 : 503);
    return {
      status: ok ? 'ok' : 'degraded',
      db,
      redis,
    };
  };
  app.get('/healthz', readiness);
  app.get('/readyz', readiness);
}
