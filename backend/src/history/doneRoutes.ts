// The mark that a group's history is sealed, set by an organizing-team app once nothing is left to seal.
// From then on the plain form of members' words is refused.
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal } from '../auth/lead.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { plainPostsForHistory, type PostKeyManager } from '../posts/repository.js';
import { keyFingerprint } from '../posts/sealedText.js';
import { plainFieldsForHistory } from './repository.js';
import { plainAnnouncementsForHistory, plainDocumentsForHistory } from './documentRoutes.js';
import { plainSuggestionsForHistory } from './suggestionRoutes.js';
import { plainTeamMessagesForHistory } from './teamRoutes.js';
import { plainFormRefused } from './plainRefusal.js';

type Queryable = Pool | PoolClient;
type Keys = PostKeyManager;

// Whether anything written before the moment is left to seal: posts, the group's fields, documents,
// deleted documents' announcements, conversations with the team, and suggestions.
export async function historyLeft(db: Queryable, initiativeId: string, km: Keys, before: string): Promise<boolean> {
  for (let after: { createdAt: string; id: string } | null = null; ;) {
    const page = await plainPostsForHistory(db, initiativeId, km, keyFingerprint, { after, limit: 1, scan: 200, before });
    if (page.items.length > 0 || page.waiting > 0) return true;
    if (!page.next) break;
    after = page.next;
  }
  if ((await plainFieldsForHistory(db, initiativeId, km)).length > 0) return true;
  if ((await plainDocumentsForHistory(db, initiativeId, km, { before })).length > 0) return true;
  if ((await plainAnnouncementsForHistory(db, initiativeId, km, { before })).length > 0) return true;
  for (let after: { createdAt: string; id: string } | null = null; ;) {
    const page = await plainTeamMessagesForHistory(db, initiativeId, km, { before, after });
    if (page.items.length > 0) return true;
    if (!page.next) break;
    after = page.next;
  }
  return (await plainSuggestionsForHistory(db, initiativeId, km, { before })).length > 0;
}

export async function registerHistoryDoneRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const doneRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-done', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Sets the mark only for the organizing team, and only when every list is empty. A moment later than now
  // is taken as now. The fields, which carry no date, are read again under the group's row lock before the
  // mark is set.
  app.post<{ Params: { id: string }; Body: { before: string } }>(
    '/initiatives/:id/history/done',
    {
      schema: {
        body: {
          type: 'object',
          required: ['before'],
          additionalProperties: false,
          properties: { before: { type: 'string', format: 'date-time', maxLength: 40 } },
        },
      },
      preHandler: [requireAuth(config), doneRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      if (!request.auth || request.auth.initiativeId !== initiativeId || !(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const writer = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (writer) {
        reply.code(403);
        return { error: writer };
      }
      const before = new Date(Math.min(Date.parse(request.body.before), Date.now())).toISOString();
      if (await plainFormRefused(app.db, initiativeId)) return { done: true };
      if (await historyLeft(app.db, initiativeId, km, before)) return { done: false };
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: 'organizer_only' } as const;
        if (await plainFormRefused(client, initiativeId)) return { done: true } as const;
        if ((await plainFieldsForHistory(client, initiativeId, km)).length > 0) return { done: false } as const;
        await client.query('update initiatives set history_sealed_at = now() where id = $1 and history_sealed_at is null', [initiativeId]);
        return { done: true } as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      return { done: outcome.done };
    },
  );
}
