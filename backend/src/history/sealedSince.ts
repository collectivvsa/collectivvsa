// The moment sealed messages went on in this deployment, as the server holds it. When it is set, the
// history routes refuse an app that names another moment, and nothing written at or after it is taken as
// history.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';

// True for a text written at or after the server's moment, or whose date cannot be read. Such a text is
// never converted as history.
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

// When the server's moment is set, a moment named in the query or body that differs from it is answered
// 409 before a history route checks anything else, so nothing is converted or marked. Each write also
// checks the text's own date.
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
