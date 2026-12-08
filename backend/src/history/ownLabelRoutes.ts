// The labels on a member's own history messages, sealed by the author's own app. Only the caller's own
// messages are listed or written.
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import type { AccessTokenClaims } from '../auth/jwt.js';
import { requireAuth } from '../auth/authenticate.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { ownPlainHistoryLabels, sealHistoryLabel, type OwnLabelViewer } from '../posts/repository.js';
import { KEY_NOT_NEWEST, SEALED_POST_LABEL_MAX, SEALED_TEXT, sealedUnderOldKey } from '../posts/sealedText.js';
import { writtenAfterSealing } from './sealedSince.js';

export const OWN_LABEL_PAGE = 50;

export function ownLabelDigest(postId: string, label: string): string {
  return createHash('sha256').update(JSON.stringify(['own-label', postId, label]), 'utf8').digest('base64url');
}

const sealSchema = {
  body: {
    type: 'object',
    required: ['items'],
    additionalProperties: false,
    properties: {
      items: {
        type: 'array',
        maxItems: OWN_LABEL_PAGE,
        items: {
          type: 'object',
          required: ['postId', 'digest', 'sealed'],
          additionalProperties: false,
          properties: {
            postId: { type: 'string', format: 'uuid' },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            sealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_POST_LABEL_MAX },
          },
        },
      },
    },
  },
} as const;

type SealedOwnLabel = { postId: string; digest: string; sealed: string };
type Skip = 'not_plain' | 'changed' | 'after_sealing';

export async function registerOwnLabelHistoryRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-own-labels-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-own-labels-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  const viewerFor = (auth: AccessTokenClaims | undefined, initiativeId: string): OwnLabelViewer | { status: number; error: string } => {
    if (!auth || auth.initiativeId !== initiativeId || (auth.role !== 'organizer' && auth.role !== 'participant')) return { status: 404, error: 'not_found' };
    return { role: auth.role, subjectId: auth.subjectId };
  };

  app.get<{ Params: { id: string } }>('/initiatives/:id/history/own-labels', { preHandler: [requireAuth(config), readRateLimit] }, async (request, reply) => {
    const viewer = viewerFor(request.auth, request.params.id);
    if ('status' in viewer) {
      reply.code(viewer.status);
      return { error: viewer.error };
    }
    const labels = await ownPlainHistoryLabels(app.db, request.params.id, viewer, km);
    return {
      items: labels
        .filter((l) => !writtenAfterSealing(config, l.createdAt))
        .map((l) => ({
          postId: l.postId,
          label: l.label,
          parentId: l.parentId,
          createdAt: l.createdAt.toISOString(),
          digest: ownLabelDigest(l.postId, l.label),
        })),
    };
  });

  // Refused whole if any label is not under the newest group key. Under the group's row lock, each must
  // still be the caller's plain label, written before the server's moment, with the same digest.
  app.post<{ Params: { id: string }; Body: { items: SealedOwnLabel[] } }>(
    '/initiatives/:id/history/own-labels',
    { schema: sealSchema, preHandler: [requireAuth(config), sealRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const viewer = viewerFor(request.auth, initiativeId);
      if ('status' in viewer) {
        reply.code(viewer.status);
        return { error: viewer.error };
      }
      if (await sealedUnderOldKey(app.db, initiativeId, 'all', request.body.items.map((i) => i.sealed))) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const sealed: string[] = [];
        const skipped: Array<{ postId: string; reason: Skip }> = [];
        const plainNow = await ownPlainHistoryLabels(client, initiativeId, viewer, km, { lock: true });
        const taken = new Set<string>();
        for (const sent of request.body.items) {
          const now = taken.has(sent.postId) ? undefined : plainNow.find((l) => l.postId === sent.postId);
          if (!now) {
            skipped.push({ postId: sent.postId, reason: 'not_plain' });
            continue;
          }
          if (writtenAfterSealing(config, now.createdAt)) {
            skipped.push({ postId: sent.postId, reason: 'after_sealing' });
            continue;
          }
          if (ownLabelDigest(now.postId, now.label) !== sent.digest) {
            skipped.push({ postId: sent.postId, reason: 'changed' });
            continue;
          }
          await sealHistoryLabel(client, sent.postId, km, sent.sealed);
          taken.add(sent.postId);
          sealed.push(sent.postId);
        }
        return { sealed, skipped };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      return outcome;
    },
  );
}
