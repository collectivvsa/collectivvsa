import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';

export function writtenAfterSealing(config: Pick<Config, 'v313SealedSince'>, at: string | Date): boolean {
  const since = config.v313SealedSince;
  if (since === null) return false;
  const written = at instanceof Date ? at.getTime() : Date.parse(at);
  return Number.isNaN(written) || written >= Date.parse(since);
}

export const HISTORY_PREFIX = '/initiatives/:id/history';

export function sameMoment(a: string, b: string): boolean {
  const at = Date.parse(a);
  return !Number.isNaN(at) && at === Date.parse(b);
}

export function registerSealedSinceCheck(app: FastifyInstance, config: Config): void {
  const since = config.v313SealedSince;
  if (since === null) return;
  app.addHook('preValidation', async (request, reply) => {
    if (!request.routeOptions.url?.startsWith(HISTORY_PREFIX)) return;
    const named = (request.query as { before?: unknown } | undefined)?.before ?? (request.body as { before?: unknown } | null | undefined)?.before;
    if (named === undefined) return;
    if (typeof named === 'string' && sameMoment(named, since)) return;
    reply.code(409);
    return reply.send({ error: 'sealed_since_mismatch' });
  });
}
