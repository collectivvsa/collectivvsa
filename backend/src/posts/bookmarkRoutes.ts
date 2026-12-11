// Routes for bookmarks, per channel: the feed, the organizers' room and the Verified chat. Only the
// organizers may set or remove the group's shared bookmark. Writes are rate limited per account.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead } from '../auth/lead.js';
import { canReadVerified } from '../auth/verified.js';
import { isPublishingBlocked } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { setBookmark, removeBookmark, bookmarksForViewer, MAX_BOOKMARK_NAME, type BookmarkScope } from './bookmarks.js';
import { KEY_NOT_NEWEST, OWN_SEALED_BOOKMARK_NAME, SEALED_BOOKMARK_NAME_MAX, SEALED_TEXT, sealedUnderOldKey } from './sealedText.js';
import { PLAIN_FORM_REFUSED, plainFormRefused } from '../history/plainRefusal.js';
import type { PostAudience } from './repository.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';

const bookmarkBodySchema = {
  type: 'object',
  properties: {
    name: { type: 'string', minLength: 1, maxLength: MAX_BOOKMARK_NAME },
    nameSealed: { type: 'string', pattern: `${SEALED_TEXT}|${OWN_SEALED_BOOKMARK_NAME}`, maxLength: SEALED_BOOKMARK_NAME_MAX },
    scope: { type: 'string', enum: ['private', 'global'] },
    highPriority: { type: 'boolean' },
  },
} as const;

export async function registerBookmarkRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'bookmark-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  async function postScope(
    postId: string,
  ): Promise<{ initiativeId: string; audience: PostAudience; withheld: boolean } | null> {
    const { rows } = await app.db.query<{ initiative_id: string; audience: PostAudience; withheld: boolean }>(
      'select initiative_id, audience, (withheld_at is not null) as withheld from posts where id = $1',
      [postId],
    );
    const row = rows[0];
    return row ? { initiativeId: row.initiative_id, audience: row.audience, withheld: row.withheld } : null;
  }

  // Lists the caller's bookmarks in one channel of their own group. The room's list answers only the
  // organizers, and the Verified chat's only its readers. Others get not found.
  const verifiedReaderOf = async (auth: NonNullable<FastifyRequest['auth']>): Promise<boolean> =>
    canReadVerified(app.db, app.keyManager, auth, auth.initiativeId);

  const listChannelBookmarks = async (
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
    audience: PostAudience,
  ) => {
    const { id: initiativeId } = request.params;
    if (!request.auth || request.auth.initiativeId !== initiativeId) {
      reply.code(403);
      return { error: 'wrong_initiative' };
    }
    const lead = await isLead(app.db, request.auth, initiativeId);
    if (audience === 'leads' && !lead) {
      reply.code(404);
      return { error: 'not_found' };
    }
    const verifiedReader = await canReadVerified(app.db, app.keyManager, request.auth, initiativeId);
    if (audience === 'verified' && !verifiedReader) {
      reply.code(404);
      return { error: 'not_found' };
    }
    const bookmarks = await bookmarksForViewer(
      app.db,
      initiativeId,
      { ...request.auth, isLead: lead, canReadVerified: verifiedReader },
      app.keyManager,
      audience,
    );
    return { bookmarks };
  };

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/bookmarks',
    { preHandler: requireAuth(config) },
    (request, reply) => listChannelBookmarks(request, reply, 'all'),
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/room/bookmarks',
    { preHandler: requireAuth(config) },
    (request, reply) => listChannelBookmarks(request, reply, 'leads'),
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/verified/bookmarks',
    { preHandler: requireAuth(config) },
    (request, reply) => listChannelBookmarks(request, reply, 'verified'),
  );

  // Adds or renames a bookmark. A post in another group, in a channel the caller cannot read, or withheld
  // gets not found. Nothing is written while the group is frozen.
  app.post<{ Params: { postId: string }; Body: { name?: string; nameSealed?: string; scope?: BookmarkScope; highPriority?: boolean } }>(
    '/posts/:postId/bookmark',
    { schema: { body: bookmarkBodySchema }, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth) {
        reply.code(401);
        return { error: 'unauthenticated' };
      }
      const scope: BookmarkScope = request.body.scope ?? 'private';
      const lead = await isLead(app.db, auth, auth.initiativeId);
      if (scope === 'global' && !lead) {
        reply.code(403);
        return { error: 'global_bookmarks_are_organizer_only' };
      }
      const scoped = await postScope(request.params.postId);
      if (!scoped || scoped.initiativeId !== auth.initiativeId || (scoped.audience === 'leads' && !lead) || (scoped.audience === 'verified' && !(await verifiedReaderOf(auth)))) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      if (scoped.withheld) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      const initiativeId = scoped.initiativeId;
      if (request.body.name !== undefined && request.body.nameSealed !== undefined) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      const sealed = request.body.nameSealed !== undefined;
      const name = sealed ? request.body.nameSealed! : (request.body.name ?? '').trim();
      if (!name) {
        reply.code(400);
        return { error: 'name_required' };
      }
      // A sealed private name must be in the form sealed to its maker's own key, and a sealed shared
      // name under the newest key of its channel. A plain name is refused once the group's history is
      // sealed.
      const ownForm = sealed && new RegExp(OWN_SEALED_BOOKMARK_NAME).test(name);
      if (sealed && ownForm !== (scope === 'private')) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      if (sealed && !ownForm && (await sealedUnderOldKey(app.db, initiativeId, scoped.audience, [name]))) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (!sealed && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        // Under the group's lock, a shared bookmark needs the caller to still be one of the organizers and
        // not muted.
        const freshLead = await isLead(client, auth, auth.initiativeId);
        if (scope === 'global' && !freshLead) return 'revoked' as const;
        if (scope === 'global' && (await isPublishingBlocked(client, auth, auth.initiativeId))) return 'muted' as const;
        return setBookmark(
          client,
          {
            postId: request.params.postId,
            viewer: { ...auth, isLead: freshLead },
            name,
            scope,
            highPriority: request.body.highPriority === true,
            nameSealed: sealed,
          },
          app.keyManager,
        );
      }, { plain: !sealed });
      if (outcome === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (outcome === 'sealed_text_required') {
        reply.code(400);
        return { error: outcome };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'global_bookmarks_are_organizer_only' };
      }
      if (outcome === 'muted') {
        reply.code(403);
        return { error: 'chat_disabled' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      return { bookmark: outcome };
    },
  );

  // Removes a bookmark. Removing the shared one needs organizer standing, checked again under the group's
  // lock, and nothing is removed while the group is frozen.
  app.post<{ Params: { postId: string }; Body: { scope?: BookmarkScope } }>(
    '/posts/:postId/bookmark/delete',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth) {
        reply.code(401);
        return { error: 'unauthenticated' };
      }
      const scope: BookmarkScope = request.body?.scope ?? 'private';
      const lead = await isLead(app.db, auth, auth.initiativeId);
      if (scope === 'global' && !lead) {
        reply.code(403);
        return { error: 'global_bookmarks_are_organizer_only' };
      }
      const scoped = await postScope(request.params.postId);
      if (!scoped || scoped.initiativeId !== auth.initiativeId || (scoped.audience === 'leads' && !lead) || (scoped.audience === 'verified' && !(await verifiedReaderOf(auth)))) {
        reply.code(404);
        return { error: 'post_not_found' };
      }
      const initiativeId = scoped.initiativeId;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const freshLead = await isLead(client, auth, auth.initiativeId);
        if (scope === 'global' && !freshLead) return 'revoked' as const;
        return removeBookmark(client, { postId: request.params.postId, viewer: { ...auth, isLead: freshLead }, scope }, app.keyManager);
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'global_bookmarks_are_organizer_only' };
      }
      return { removed: outcome };
    },
  );
}
