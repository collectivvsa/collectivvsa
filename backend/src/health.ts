// Health checks: /livez answers while the process runs, and /readyz and /healthz also check the database
// and Redis. They return no member data. And /robots.txt, the rules for crawlers.
import type { FastifyInstance } from 'fastify';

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
    const [dbCheck, redisCheck] = await Promise.allSettled([app.db.query('select 1'), app.redis.ping()]);
    const ok = dbCheck.status === 'fulfilled' && redisCheck.status === 'fulfilled';
    reply.code(ok ? 200 : 503);
    return {
      status: ok ? 'ok' : 'degraded',
      db: dbCheck.status,
      redis: redisCheck.status,
    };
  };
  app.get('/healthz', readiness);
  app.get('/readyz', readiness);
}
