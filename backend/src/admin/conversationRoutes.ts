// Members' conversations as the console reads them: those with the operators for the operators, and those with labor
// organizers for them alone. Each is known by an opaque handle, and every route first checks the
// handle is a conversation of its own kind, so neither side can open the other's.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { mutateUnlessInitiativeClosing, mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { SEARCH_MAX_QUERY, SEARCH_MIN_QUERY, searchSupportThread } from '../search/repository.js';
import {
  conversationIsKind,
  countConversationsAwaitingReply,
  deleteAdminReply,
  editAdminReply,
  getContentDekRefByHandle,
  getInitiativeIdByHandle,
  getSupportNote,
  getThreadByHandle,
  insertAdminReply,
  listConversationsForAdmin,
  setSupportNote,
  DEFAULT_CONVERSATIONS_LIMIT,
  DEFAULT_THREAD_LIMIT,
  MAX_CONVERSATIONS_LIMIT,
  MAX_THREAD_LIMIT,
  type StandingKind,
} from '../support/repository.js';
import { requireAdmin } from './authenticate.js';
import { getAdminProfile, logAdminAccess } from './repository.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ADMIN_NOTE = 4000;

const inboxSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: MAX_CONVERSATIONS_LIMIT },
      offset: { type: 'integer', minimum: 0 },
    },
  },
} as const;
const threadSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: MAX_THREAD_LIMIT },
      beforeCreatedAt: { type: 'string', format: 'date-time' },
      beforeId: { type: 'string', maxLength: 64 },
      afterCreatedAt: { type: 'string', format: 'date-time' },
      afterId: { type: 'string', maxLength: 64 },
    },
  },
} as const;
const messageSchema = {
  body: {
    type: 'object',
    required: ['body'],
    additionalProperties: false,
    properties: { body: { type: 'string', minLength: 1, maxLength: 4000 } },
  },
} as const;
const searchSchema = {
  body: {
    type: 'object',
    required: ['query'],
    additionalProperties: false,
    properties: {
      query: { type: 'string', minLength: SEARCH_MIN_QUERY, maxLength: SEARCH_MAX_QUERY },
      cursor: {
        type: 'object',
        required: ['createdAt', 'id'],
        additionalProperties: false,
        properties: { createdAt: { type: 'string', format: 'date-time' }, id: { type: 'string', maxLength: 64 } },
      },
    },
  },
} as const;
const noteSchema = {
  body: {
    type: 'object',
    required: ['note'],
    additionalProperties: false,
    properties: { note: { type: 'string', maxLength: MAX_ADMIN_NOTE } },
  },
} as const;

interface HandleParams {
  handle: string;
}
type InboxReq = { Querystring: { limit?: number; offset?: number } };
type ThreadReq = {
  Params: HandleParams;
  Querystring: { limit?: number; beforeCreatedAt?: string; beforeId?: string; afterCreatedAt?: string; afterId?: string };
};
type SearchReq = { Params: HandleParams; Body: { query: string; cursor?: { createdAt: string; id: string } } };
type ReplyReq = { Params: HandleParams; Body: { body: string } };
type EditReq = { Params: HandleParams & { id: string }; Body: { body: string } };
type DeleteReq = { Params: HandleParams & { id: string } };

export async function registerConversationRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const admin = config.admin;
  const adminDb = app.adminDb;
  if (!admin || !adminDb) return;
  const authGate = requireAdmin(admin);
  const writeLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-write', limits: WRITE_LIMITS, identify: (request) => request.admin?.adminId ?? null },
  ]);
  const log = async (request: FastifyRequest, status: number): Promise<void> => {
    if (request.admin) await logAdminAccess(adminDb, request.admin.adminId, request.routeOptions.url ?? '', status).catch(() => undefined);
  };

  // A handle of another kind of conversation is answered exactly as one that does not exist.
  const ofKind = (kind: StandingKind) => async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const { handle } = request.params as HandleParams;
    if (!UUID_RE.test(handle) || !(await conversationIsKind(adminDb, handle, kind))) {
      reply.code(404).send({ error: 'conversation_not_found' });
    }
  };

  // The inbox: conversations by handle, with message counts, the last time and whether a reply is awaited.
  // The console's database role can read a conversation's handle and kind, not its group or member. Each
  // read is logged.
  const inbox = (kind: StandingKind) => async (request: FastifyRequest<InboxReq>) => {
    const { conversations, hasMore } = await listConversationsForAdmin(adminDb, kind, {
      limit: request.query.limit ?? DEFAULT_CONVERSATIONS_LIMIT,
      offset: request.query.offset ?? 0,
    });
    await log(request, 200);
    return { conversations, hasMore };
  };

  // One conversation by handle. Its messages are read as ciphertext through the console's database role and
  // decrypted by the web server with the group's content key, found from the handle. The answer carries no
  // member or group ID and no account ID of whoever replied, only whether the reader wrote each reply.
  const thread = () => async (request: FastifyRequest<ThreadReq>) => {
    const { limit, beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
    const before = beforeCreatedAt && beforeId ? { createdAt: new Date(beforeCreatedAt), id: beforeId } : undefined;
    const after = afterCreatedAt && afterId ? { createdAt: new Date(afterCreatedAt), id: afterId } : undefined;
    const encMessages = await getThreadByHandle(adminDb, request.params.handle, { limit: limit ?? DEFAULT_THREAD_LIMIT, before, after });
    const dekRef = await getContentDekRefByHandle(app.db, request.params.handle);
    const messages = await Promise.all(
      encMessages.map(async ({ bodyEnc, adminId, ...m }) => ({
        ...m,
        mine: adminId !== null && adminId === request.admin?.adminId,
        body: dekRef ? await app.keyManager.unwrapDek(dekRef, bodyEnc).catch(() => '[unavailable]') : '[unavailable]',
      })),
    );
    await log(request, 200);
    return { messages };
  };

  // Searches the one conversation named by its handle, decrypting it in batches in memory. There is no
  // search across conversations, and the search words travel in the request body.
  const search = () => async (request: FastifyRequest<SearchReq>, reply: FastifyReply) => {
    const dekRef = await getContentDekRefByHandle(app.db, request.params.handle);
    if (!dekRef) {
      reply.code(404);
      return { error: 'conversation_not_found' };
    }
    const page = await searchSupportThread(
      app.db,
      { handle: request.params.handle, query: request.body.query, cursor: request.body.cursor ?? null },
      (blob) => app.keyManager.unwrapDek(dekRef, blob),
    );
    await log(request, 200);
    return page;
  };

  // A reply is encrypted with the group's content key and stored with the writer's account ID, so it shows
  // their current support name and avatar. It is refused once the group's closing has begun, and a
  // labor organizer's while that feature is off.
  const replyTo = (kind: StandingKind) => async (request: FastifyRequest<ReplyReq>, reply: FastifyReply) => {
    const body = request.body.body.trim();
    if (!body) {
      reply.code(400);
      return { error: 'empty_message' };
    }
    const adminId = request.admin?.adminId;
    if (!adminId) {
      reply.code(401);
      return { error: 'unauthorized' };
    }
    if (kind === 'professional' && !config.professionalOrganizersEnabled) {
      reply.code(403);
      return { error: 'labor_organizers_unavailable' };
    }
    const profile = await getAdminProfile(adminDb, adminId);
    const initiativeId = await getInitiativeIdByHandle(app.db, request.params.handle);
    if (!initiativeId) {
      reply.code(404);
      return { error: 'conversation_not_found' };
    }
    const message = await mutateUnlessInitiativeClosing(app.db, initiativeId, (client) =>
      insertAdminReply(
        client,
        request.params.handle,
        body,
        {
          id: adminId,
          displayName: profile?.supportDisplayName ?? null,
          avatar: profile?.supportAvatar ?? null,
          emblemColor: profile?.supportEmblemColor ?? null,
        },
        app.keyManager,
      ),
    );
    if (message === 'closing') {
      reply.code(409);
      return { error: 'initiative_closing' };
    }
    if (!message) {
      reply.code(404);
      return { error: 'conversation_not_found' };
    }
    await log(request, 201);
    reply.code(201);
    return { message };
  };

  // Whoever replied may edit or delete only their own replies. An edit is marked as edited for the member,
  // and is refused once the group's closing has begun.
  const editReply = () => async (request: FastifyRequest<EditReq>, reply: FastifyReply) => {
    const { handle, id } = request.params;
    const adminId = request.admin?.adminId;
    if (!adminId) {
      reply.code(401);
      return { error: 'unauthorized' };
    }
    if (!UUID_RE.test(id)) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    const body = request.body.body.trim();
    if (!body) {
      reply.code(400);
      return { error: 'empty_message' };
    }
    const initiativeId = await getInitiativeIdByHandle(app.db, handle);
    if (!initiativeId) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    const ok = await mutateUnlessInitiativeClosing(app.db, initiativeId, (client) =>
      editAdminReply(client, handle, id, adminId, body, initiativeId, app.keyManager),
    );
    if (ok === 'closing') {
      reply.code(409);
      return { error: 'initiative_closing' };
    }
    if (!ok) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    await log(request, 200);
    return { ok: true };
  };

  const deleteReply = () => async (request: FastifyRequest<DeleteReq>, reply: FastifyReply) => {
    const { handle, id } = request.params;
    const adminId = request.admin?.adminId;
    if (!adminId) {
      reply.code(401);
      return { error: 'unauthorized' };
    }
    if (!UUID_RE.test(id) || !(await deleteAdminReply(app.db, handle, id, adminId))) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    await log(request, 200);
    return { ok: true };
  };

  const inKind = (kind: StandingKind) => ({ preHandler: [authGate, ofKind(kind)] });
  const writeInKind = (kind: StandingKind) => ({ preHandler: [authGate, writeLimit, ofKind(kind)] });

  // Members' conversations with the operators, for the operators.
  app.get<InboxReq>('/admin/support', { schema: inboxSchema, preHandler: authGate }, inbox('member'));
  app.get<ThreadReq>('/admin/support/:handle', { schema: threadSchema, ...inKind('member') }, thread());
  app.post<SearchReq>('/admin/support/:handle/search', { schema: searchSchema, ...inKind('member') }, search());
  app.post<ReplyReq>('/admin/support/:handle/reply', { schema: messageSchema, ...writeInKind('member') }, replyTo('member'));
  app.post<EditReq>('/admin/support/:handle/messages/:id/edit', { schema: messageSchema, ...writeInKind('member') }, editReply());
  app.post<DeleteReq>('/admin/support/:handle/messages/:id/delete', writeInKind('member'), deleteReply());

  // The operators' private note on a member's thread, never shown to the member and kept encrypted with
  // the group's content key. A change is refused while the group is frozen, under a legal hold or closing.
  // Labor organizers keep no notes on a member.
  app.get<{ Params: HandleParams }>('/admin/support/:handle/note', inKind('member'), async (request) => {
    const note = await getSupportNote(app.db, request.params.handle, app.keyManager);
    await log(request, 200);
    return { note };
  });

  app.patch<{ Params: HandleParams; Body: { note: string } }>(
    '/admin/support/:handle/note',
    { schema: noteSchema, ...writeInKind('member') },
    async (request, reply) => {
      const initiativeId = await getInitiativeIdByHandle(app.db, request.params.handle);
      if (!initiativeId) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        setSupportNote(client, request.params.handle, request.body.note, app.keyManager),
      );
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      await log(request, 200);
      return { ok: true };
    },
  );

  // Members' conversations with labor organizers, for them alone. Operators are refused these routes.
  app.get<InboxReq>('/admin/professional/conversations', { schema: inboxSchema, preHandler: authGate }, inbox('professional'));
  app.get<ThreadReq>('/admin/professional/conversations/:handle', { schema: threadSchema, ...inKind('professional') }, thread());
  app.post<SearchReq>('/admin/professional/conversations/:handle/search', { schema: searchSchema, ...inKind('professional') }, search());
  app.post<ReplyReq>('/admin/professional/conversations/:handle/reply', { schema: messageSchema, ...writeInKind('professional') }, replyTo('professional'));
  app.post<EditReq>('/admin/professional/conversations/:handle/messages/:id/edit', { schema: messageSchema, ...writeInKind('professional') }, editReply());
  app.post<DeleteReq>('/admin/professional/conversations/:handle/messages/:id/delete', writeInKind('professional'), deleteReply());

  // For the labor organizers' own tab: how many conversations await a reply, and whether members can
  // write to them yet.
  app.get('/admin/professional/status', { preHandler: authGate }, async () => ({
    open: config.professionalOrganizersEnabled,
    awaitingReply: await countConversationsAwaitingReply(adminDb, 'professional'),
  }));
}
