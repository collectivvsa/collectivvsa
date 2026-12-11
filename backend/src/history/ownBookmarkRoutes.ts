// A member's private bookmark names, sealed to their own key by their own app. Only the caller's own
// bookmarks, in channels they read now, are listed or written.
import { writtenAfterSealing } from './sealedSince.js';
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead } from '../auth/lead.js';
import { canReadVerified } from '../auth/verified.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { ownPlainBookmarkNames, writeOwnBookmarkNameSealed, type BookmarkViewer } from '../posts/bookmarks.js';
import { OWN_SEALED_BOOKMARK_NAME } from '../posts/sealedText.js';

export const OWN_BOOKMARK_PAGE = 50;

export function ownBookmarkDigest(postId: string, name: string): string {
  return createHash('sha256').update(JSON.stringify(['own-bookmark-name', postId, name]), 'utf8').digest('base64url');
}

const sealSchema = {
  body: {
    type: 'object',
    required: ['items', 'publicKey'],
    additionalProperties: false,
    properties: {
      publicKey: { type: 'string', minLength: 1, maxLength: 200 },
      items: {
        type: 'array',
        maxItems: OWN_BOOKMARK_PAGE,
        items: {
          type: 'object',
          required: ['postId', 'digest', 'sealed'],
          additionalProperties: false,
          properties: {
            postId: { type: 'string', format: 'uuid' },
            digest: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
            sealed: { type: 'string', pattern: OWN_SEALED_BOOKMARK_NAME },
          },
        },
      },
    },
  },
} as const;

type SealedOwnName = { postId: string; digest: string; sealed: string };

export async function registerOwnBookmarkHistoryRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const readRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-own-bookmarks-read', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const sealRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'history-own-bookmarks-seal', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  const viewerFor = async (
    auth: FastifyRequest['auth'],
    initiativeId: string,
  ): Promise<{ viewer: BookmarkViewer } | { status: number; error: string }> => {
    if (!auth || auth.initiativeId !== initiativeId) return { status: 404, error: 'not_found' };
    const lead = await isLead(app.db, auth, initiativeId);
    const verifiedReader = await canReadVerified(app.db, km, auth, initiativeId);
    return { viewer: { ...auth, isLead: lead, canReadVerified: verifiedReader } };
  };

  app.get<{ Params: { id: string } }>('/initiatives/:id/history/own-bookmarks', { preHandler: [requireAuth(config), readRateLimit] }, async (request, reply) => {
    const found = await viewerFor(request.auth, request.params.id);
    if ('status' in found) {
      reply.code(found.status);
      return { error: found.error };
    }
    const names = await ownPlainBookmarkNames(app.db, request.params.id, found.viewer, km);
    return {
      items: names.map((b) => ({
        postId: b.postId,
        channel: b.channel,
        text: b.name,
        createdAt: b.createdAt.toISOString(),
        digest: ownBookmarkDigest(b.postId, b.name),
      })),
    };
  });

  // Refused whole unless the key the names were sealed to is still the caller's, read with their row
  // locked. Each name must still be plain, written before the server's moment, and match its digest.
  app.post<{ Params: { id: string }; Body: { items: SealedOwnName[]; publicKey: string } }>(
    '/initiatives/:id/history/own-bookmarks',
    { schema: sealSchema, preHandler: [requireAuth(config), sealRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const found = await viewerFor(request.auth, initiativeId);
      if ('status' in found) {
        reply.code(found.status);
        return { error: found.error };
      }
      const { viewer } = found;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const { rows: keyRows } = await client.query<{ public_key: string | null }>(
          viewer.role === 'organizer'
            ? `select p.public_key from organizer_credentials oc join participants p on p.id = oc.participant_id where oc.id = $1 for update of p`
            : 'select public_key from participants where id = $1 for update',
          [viewer.subjectId],
        );
        if (keyRows[0]?.public_key !== request.body.publicKey) return { refused: 'key_changed' } as const;
        const sealed: string[] = [];
        const skipped: Array<{ postId: string; reason: 'not_plain' | 'changed' | 'after_sealing' }> = [];
        const plainNow = await ownPlainBookmarkNames(client, initiativeId, viewer, km);
        const dekRef = (await client.query<{ content_dek_ref: string }>('select content_dek_ref from initiatives where id = $1', [initiativeId])).rows[0]!.content_dek_ref;
        const taken = new Set<string>();
        for (const sent of request.body.items) {
          const now = taken.has(sent.postId) ? undefined : plainNow.find((b) => b.postId === sent.postId);
          if (!now) {
            skipped.push({ postId: sent.postId, reason: 'not_plain' });
            continue;
          }
          if (writtenAfterSealing(config, now.createdAt)) {
            skipped.push({ postId: sent.postId, reason: 'after_sealing' });
            continue;
          }
          if (ownBookmarkDigest(now.postId, now.name) !== sent.digest) {
            skipped.push({ postId: sent.postId, reason: 'changed' });
            continue;
          }
          if (!(await writeOwnBookmarkNameSealed(client, viewer, sent.postId, await km.wrapDek(dekRef, sent.sealed), km))) {
            skipped.push({ postId: sent.postId, reason: 'not_plain' });
            continue;
          }
          taken.add(sent.postId);
          sealed.push(sent.postId);
        }
        return { sealed, skipped };
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in outcome) {
        reply.code(409);
        return { error: outcome.refused };
      }
      return outcome;
    },
  );
}
