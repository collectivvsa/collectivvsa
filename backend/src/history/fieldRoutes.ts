// Re-sealing the group's own plain fields by an organizing-team app. Unlike members' words, these carry no
// franking check.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal } from '../auth/lead.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { PLAIN_LIMITS, SEALED_TEXT, sealedUnderOldKey } from '../posts/sealedText.js';
import { MAX_AREA_NAME } from '../noShortcuts/routes.js';
import { MAX_TEST_ACTION } from '../noShortcuts/majorityTest.js';
import { MAX_SHIFT_NOTE } from '../strike/shifts.js';
import { MAX_BOOKMARK_NAME } from '../posts/bookmarks.js';
import { HISTORY_SEALED_MAX, sealedLengthFor } from './routes.js';
import { plainFieldsForHistory, sealFieldForHistory, type HistoryFieldKind } from './repository.js';

export const FIELD_PAGE = 50;

const KINDS: readonly HistoryFieldKind[] = [
  'description', 'strike-details', 'meeting-details', 'area-name', 'test-action', 'shift-note',
  'verified-strike-details', 'verified-meeting-details', 'verified-test-action', 'record-shift-note', 'bookmark-name',
];
const sealSchema = {
  body: {
    type: 'object',
    required: ['items'],
    additionalProperties: false,
    properties: {
      items: {
        type: 'array',
        maxItems: FIELD_PAGE,
        items: {
          type: 'object',
          required: ['kind', 'id', 'digest', 'sealed'],
          additionalProperties: false,
          properties: {
            kind: { type: 'string', enum: [...KINDS] },
            id: { type: 'string', maxLength: 64 },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            sealed: { type: 'string', pattern: SEALED_TEXT, maxLength: HISTORY_SEALED_MAX },
          },
        },
      },
    },
  },
} as const;

type SealedField = { kind: HistoryFieldKind; id: string; digest: string; sealed: string };

export async function registerHistoryFieldRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-fields-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-fields-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  const FIELD_PLAIN_MAX: Record<HistoryFieldKind, number> = {
    description: PLAIN_LIMITS.description,
    'strike-details': PLAIN_LIMITS.details,
    'meeting-details': PLAIN_LIMITS.details,
    'area-name': MAX_AREA_NAME,
    'test-action': MAX_TEST_ACTION,
    'shift-note': MAX_SHIFT_NOTE,
    'verified-strike-details': PLAIN_LIMITS.details,
    'verified-meeting-details': PLAIN_LIMITS.details,
    'verified-test-action': MAX_TEST_ACTION,
    'record-shift-note': MAX_SHIFT_NOTE,
    'bookmark-name': MAX_BOOKMARK_NAME,
  };

  const gate = async (auth: Parameters<typeof isLead>[1], initiativeId: string): Promise<{ status: number; error: string } | null> => {
    if (!auth || auth.initiativeId !== initiativeId || !(await isLead(app.db, auth, initiativeId))) return { status: 404, error: 'not_found' };
    return null;
  };

  // Lists every plain field with its digest, to the organizing team only.
  app.get<{ Params: { id: string } }>('/initiatives/:id/history/fields', { preHandler: [requireAuth(config), readRateLimit] }, async (request, reply) => {
    const refused = await gate(request.auth, request.params.id);
    if (refused) {
      reply.code(refused.status);
      return { error: refused.error };
    }
    return { items: await plainFieldsForHistory(app.db, request.params.id, km) };
  });

  // Takes a field only from an organizer or co-organizer who may write, under the group's row lock, while
  // it is still plain with the same digest, within its sealed length and under the newest key of its
  // channel.
  app.post<{ Params: { id: string }; Body: { items: SealedField[] } }>(
    '/initiatives/:id/history/fields',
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
        const sealed: Array<{ kind: HistoryFieldKind; id: string }> = [];
        const skipped: Array<{ kind: HistoryFieldKind; id: string; reason: 'not_plain' | 'changed' | 'key_not_newest' | 'malformed' }> = [];
        const plainNow = await plainFieldsForHistory(client, initiativeId, km);
        const taken = new Set<string>();
        for (const sent of request.body.items) {
          const now = taken.has(`${sent.kind}:${sent.id}`) ? undefined : plainNow.find((f) => f.kind === sent.kind && f.id === sent.id);
          if (!now) {
            skipped.push({ kind: sent.kind, id: sent.id, reason: 'not_plain' });
            continue;
          }
          if (sent.sealed.length > sealedLengthFor(FIELD_PLAIN_MAX[sent.kind])) {
            skipped.push({ kind: sent.kind, id: sent.id, reason: 'malformed' });
            continue;
          }
          if (now.digest !== sent.digest) {
            skipped.push({ kind: sent.kind, id: sent.id, reason: 'changed' });
            continue;
          }
          if (await sealedUnderOldKey(client, initiativeId, now.channel, [sent.sealed])) {
            skipped.push({ kind: sent.kind, id: sent.id, reason: 'key_not_newest' });
            continue;
          }
          await sealFieldForHistory(client, initiativeId, km, { kind: sent.kind, id: sent.id }, sent.sealed);
          taken.add(`${sent.kind}:${sent.id}`);
          sealed.push({ kind: sent.kind, id: sent.id });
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
