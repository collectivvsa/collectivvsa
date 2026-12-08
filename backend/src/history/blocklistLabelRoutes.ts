// Re-sealing the plain labels the organizing team gave to addresses blocked from joining, with the
// organizers' room key, by an organizing-team app.
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal } from '../auth/lead.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen, plainBlocklistLabels, sealBlocklistLabel } from '../initiatives/repository.js';
import { SEALED_BLOCKLIST_LABEL_MAX, SEALED_TEXT, sealedUnderOldKey } from '../posts/sealedText.js';
import { writtenAfterSealing } from './sealedSince.js';

export const BLOCKLIST_LABEL_PAGE = 50;

export function blocklistLabelDigest(entryId: string, label: string): string {
  return createHash('sha256').update(JSON.stringify(['blocklist-label', entryId, label]), 'utf8').digest('base64url');
}

const sealSchema = {
  body: {
    type: 'object',
    required: ['items'],
    additionalProperties: false,
    properties: {
      items: {
        type: 'array',
        maxItems: BLOCKLIST_LABEL_PAGE,
        items: {
          type: 'object',
          required: ['id', 'digest', 'sealed'],
          additionalProperties: false,
          properties: {
            id: { type: 'string', format: 'uuid' },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            sealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_BLOCKLIST_LABEL_MAX },
          },
        },
      },
    },
  },
} as const;

type SealedLabel = { id: string; digest: string; sealed: string };
type Skip = 'not_plain' | 'changed' | 'after_sealing' | 'key_not_newest';

const before = (config: Config, createdAt: string | null): boolean => createdAt !== null && !writtenAfterSealing(config, createdAt);

export async function registerBlocklistLabelHistoryRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-blocklist-labels-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-blocklist-labels-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  const gate = async (auth: Parameters<typeof isLead>[1], initiativeId: string): Promise<{ status: number; error: string } | null> => {
    if (!auth || auth.initiativeId !== initiativeId || !(await isLead(app.db, auth, initiativeId))) return { status: 404, error: 'not_found' };
    return null;
  };

  // Lists the plain labels written before the server's moment, to the organizing team only.
  app.get<{ Params: { id: string } }>('/initiatives/:id/history/blocklist-labels', { preHandler: [requireAuth(config), readRateLimit] }, async (request, reply) => {
    const refused = await gate(request.auth, request.params.id);
    if (refused) {
      reply.code(refused.status);
      return { error: refused.error };
    }
    const labels = await plainBlocklistLabels(app.db, request.params.id, km);
    return {
      items: labels
        .filter((l) => before(config, l.createdAt))
        .map((l) => ({ id: l.id, text: l.label, createdAt: l.createdAt, digest: blocklistLabelDigest(l.id, l.label) })),
    };
  });

  // Takes a label under the group's row lock only while it is still plain, dated before the server's
  // moment, with the same digest, and under the room's newest key.
  app.post<{ Params: { id: string }; Body: { items: SealedLabel[] } }>(
    '/initiatives/:id/history/blocklist-labels',
    { schema: sealSchema, preHandler: [requireAuth(config), sealRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const refused = await gate(request.auth, initiativeId);
      if (refused) {
        reply.code(refused.status);
        return { error: refused.error };
      }
      const writer = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (writer) {
        reply.code(403);
        return { error: writer };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (await leadWriteRefusal(client, request.auth, initiativeId)) return { refused: 'organizer_only' } as const;
        const sealed: string[] = [];
        const skipped: Array<{ id: string; reason: Skip }> = [];
        const plainNow = await plainBlocklistLabels(client, initiativeId, km, { lock: true });
        const taken = new Set<string>();
        for (const sent of request.body.items) {
          const now = taken.has(sent.id) ? undefined : plainNow.find((l) => l.id === sent.id);
          if (!now) {
            skipped.push({ id: sent.id, reason: 'not_plain' });
            continue;
          }
          if (!before(config, now.createdAt)) {
            skipped.push({ id: sent.id, reason: 'after_sealing' });
            continue;
          }
          if (blocklistLabelDigest(now.id, now.label) !== sent.digest) {
            skipped.push({ id: sent.id, reason: 'changed' });
            continue;
          }
          if (await sealedUnderOldKey(client, initiativeId, 'leads', [sent.sealed])) {
            skipped.push({ id: sent.id, reason: 'key_not_newest' });
            continue;
          }
          await sealBlocklistLabel(client, initiativeId, sent.id, sent.sealed, km);
          taken.add(sent.id);
          sealed.push(sent.id);
        }
        return { sealed, skipped };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      return outcome;
    },
  );
}
