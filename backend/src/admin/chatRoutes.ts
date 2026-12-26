// The console's three chats, each with the same routes: the operators' own, the labor organizers' own
// and the one they share. Reading a chat is not logged. Posting, editing and deleting are.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { SEARCH_MAX_QUERY, SEARCH_MIN_QUERY } from '../search/repository.js';
import { requireAdmin } from './authenticate.js';
import { logAdminAccess } from './repository.js';
import { peopleInRoom, type ChatRoom } from './chatRooms.js';
import { dismissOperatorReferences, listOperatorReferences } from './operatorChatMentions.js';
import {
  deleteOperatorChatMessage,
  editOperatorChatMessage,
  getOperatorChatMessage,
  listOperatorChatMessages,
  listRepliesToOperatorChatMessage,
  postOperatorChatMessage,
  searchOperatorChatMessages,
  OPERATOR_CHAT_MAX_BODY,
  OPERATOR_CHAT_MAX_LIMIT,
} from './operatorChatRepository.js';
import {
  bookmarksForOperator,
  removeOperatorChatBookmark,
  setOperatorChatBookmark,
  MAX_OPERATOR_BOOKMARK_NAME,
  type OperatorBookmarkScope,
} from './operatorChatBookmarks.js';

const DEFAULT_OPERATOR_CHAT_LIMIT = 50;

interface PageQuery {
  limit?: number;
  beforeCreatedAt?: string;
  beforeId?: string;
  afterCreatedAt?: string;
  afterId?: string;
}

type PageReq = { Querystring: PageQuery };
type SearchReq = { Body: { query: string; cursor?: { createdAt: string; id: string } } };
type PostReq = { Body: { body: string; replyToId?: string } };
type IdReq = { Params: { id: string } };
type EditReq = { Params: { id: string }; Body: { body: string } };
type MarkReq = { Params: { id: string }; Body: { name: string; scope?: OperatorBookmarkScope; highPriority?: boolean } };
type UnmarkReq = { Params: { id: string }; Body: { scope?: OperatorBookmarkScope } };

const pageSchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: OPERATOR_CHAT_MAX_LIMIT },
      beforeCreatedAt: { type: 'string', format: 'date-time' },
      beforeId: { type: 'string', maxLength: 64 },
      afterCreatedAt: { type: 'string', format: 'date-time' },
      afterId: { type: 'string', maxLength: 64 },
    },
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

const postSchema = {
  body: {
    type: 'object',
    required: ['body'],
    additionalProperties: false,
    properties: {
      body: { type: 'string', minLength: 1, maxLength: OPERATOR_CHAT_MAX_BODY },
      replyToId: { type: 'string', maxLength: 64 },
    },
  },
} as const;
const idParams = { params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } } as const;
const editSchema = {
  body: {
    type: 'object',
    required: ['body'],
    additionalProperties: false,
    properties: { body: { type: 'string', minLength: 1, maxLength: OPERATOR_CHAT_MAX_BODY } },
  },
  ...idParams,
} as const;
const bookmarkSchema = {
  body: {
    type: 'object',
    required: ['name'],
    additionalProperties: false,
    properties: {
      name: { type: 'string', minLength: 1, maxLength: MAX_OPERATOR_BOOKMARK_NAME },
      scope: { type: 'string', enum: ['private', 'shared'] },
      highPriority: { type: 'boolean' },
    },
  },
  ...idParams,
} as const;

export async function registerChatRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const admin = config.admin;
  const adminDb = app.adminDb;
  if (!admin || !adminDb) return;
  const authGate = requireAdmin(admin);
  const writeLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-write', limits: WRITE_LIMITS, identify: (request) => request.admin?.adminId ?? null },
  ]);

  const signedIn = (request: FastifyRequest, reply: FastifyReply): string | null => {
    if (request.admin) return request.admin.adminId;
    reply.code(401);
    return null;
  };
  const UNAUTHORIZED = { error: 'unauthorized' };
  const log = (request: FastifyRequest, adminId: string, status: number) =>
    logAdminAccess(adminDb, adminId, request.routeOptions.url ?? '', status).catch(() => undefined);

  const list = (room: ChatRoom) => async (request: FastifyRequest<PageReq>, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    const { limit, beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
    const before = beforeCreatedAt && beforeId ? { createdAt: beforeCreatedAt, id: beforeId } : undefined;
    const after = afterCreatedAt && afterId ? { createdAt: afterCreatedAt, id: afterId } : undefined;
    return { messages: await listOperatorChatMessages(adminDb, room, me, { limit: limit ?? DEFAULT_OPERATOR_CHAT_LIMIT, before, after }) };
  };

  // Searches one chat. The search words travel in the request body, and nothing about a search is stored or
  // logged.
  const search = (room: ChatRoom) => async (request: FastifyRequest<SearchReq>, reply: FastifyReply) => {
    if (!signedIn(request, reply)) return UNAUTHORIZED;
    const page = await searchOperatorChatMessages(adminDb, room, { query: request.body.query, cursor: request.body.cursor ?? null });
    if (!page) {
      reply.code(400);
      return { error: 'invalid_cursor' };
    }
    return page;
  };

  const post = (room: ChatRoom) => async (request: FastifyRequest<PostReq>, reply: FastifyReply) => {
    const body = request.body.body.trim();
    if (!body) {
      reply.code(400);
      return { error: 'empty_message' };
    }
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    const id = await postOperatorChatMessage(adminDb, room, me, body, request.body.replyToId ?? null);
    await log(request, me, 201);
    reply.code(201);
    return { ok: true, id };
  };

  const single = (room: ChatRoom) => async (request: FastifyRequest<IdReq>, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    const message = await getOperatorChatMessage(adminDb, room, request.params.id, me);
    if (!message) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    return { message };
  };

  const replies = (room: ChatRoom) => async (request: FastifyRequest<IdReq>, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    return { messages: await listRepliesToOperatorChatMessage(adminDb, room, request.params.id, me) };
  };

  // Replies to the signed-in account's messages and mentions of them. There is no way to ask about anyone
  // else's.
  const references = (room: ChatRoom) => async (request: FastifyRequest, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    return me ? listOperatorReferences(adminDb, room, me) : UNAUTHORIZED;
  };

  const dismiss = (room: ChatRoom) => async (request: FastifyRequest, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    await dismissOperatorReferences(adminDb, room, me);
    return { entries: [], total: 0 };
  };

  const edit = (room: ChatRoom) => async (request: FastifyRequest<EditReq>, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    const body = request.body.body.trim();
    if (!body) {
      reply.code(400);
      return { error: 'empty_message' };
    }
    if (!(await editOperatorChatMessage(adminDb, room, request.params.id, me, body))) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    await log(request, me, 200);
    return { ok: true };
  };

  const remove = (room: ChatRoom) => async (request: FastifyRequest<IdReq>, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    if (!(await deleteOperatorChatMessage(adminDb, room, request.params.id, me))) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    await log(request, me, 204);
    reply.code(204);
    return undefined;
  };

  // Bookmarks on a chat's messages: each reader gets the shared ones and their own private ones.
  const bookmarks = (room: ChatRoom) => async (request: FastifyRequest, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    return me ? { bookmarks: await bookmarksForOperator(adminDb, room, me) } : UNAUTHORIZED;
  };

  const setBookmark = (room: ChatRoom) => async (request: FastifyRequest<MarkReq>, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    const name = request.body.name.trim();
    if (!name) {
      reply.code(400);
      return { error: 'name_required' };
    }
    const bookmark = await setOperatorChatBookmark(adminDb, {
      room,
      messageId: request.params.id,
      adminId: me,
      name,
      scope: request.body.scope ?? 'private',
      highPriority: request.body.highPriority === true,
    });
    if (!bookmark) {
      reply.code(404);
      return { error: 'message_not_found' };
    }
    return { bookmark };
  };

  const removeBookmark = (room: ChatRoom) => async (request: FastifyRequest<UnmarkReq>, reply: FastifyReply) => {
    const me = signedIn(request, reply);
    if (!me) return UNAUTHORIZED;
    return {
      removed: await removeOperatorChatBookmark(adminDb, { room, messageId: request.params.id, adminId: me, scope: request.body?.scope ?? 'private' }),
    };
  };

  const people = (room: ChatRoom) => async () => ({ people: await peopleInRoom(adminDb, room) });

  const read = { preHandler: authGate };
  const write = { preHandler: [authGate, writeLimit] };

  // The operators' own chat, for operators only.
  app.get<PageReq>('/admin/operator-chat', { schema: pageSchema, ...read }, list('operators'));
  app.post<PostReq>('/admin/operator-chat', { schema: postSchema, ...write }, post('operators'));
  app.post<SearchReq>('/admin/operator-chat/search', { schema: searchSchema, ...read }, search('operators'));
  app.get('/admin/operator-chat/references', read, references('operators'));
  app.post('/admin/operator-chat/references/dismiss', write, dismiss('operators'));
  app.get('/admin/operator-chat/bookmarks', read, bookmarks('operators'));
  app.get<IdReq>('/admin/operator-chat/:id', { schema: idParams, ...read }, single('operators'));
  app.get<IdReq>('/admin/operator-chat/:id/replies', { schema: idParams, ...read }, replies('operators'));
  app.patch<EditReq>('/admin/operator-chat/:id', { schema: editSchema, ...write }, edit('operators'));
  app.delete<IdReq>('/admin/operator-chat/:id', { schema: idParams, ...write }, remove('operators'));
  app.post<MarkReq>('/admin/operator-chat/:id/bookmark', { schema: bookmarkSchema, ...write }, setBookmark('operators'));
  app.post<UnmarkReq>('/admin/operator-chat/:id/bookmark/delete', { schema: idParams, ...write }, removeBookmark('operators'));

  // The chat labor organizers keep among themselves, closed to operators.
  app.get<PageReq>('/admin/professional/chat', { schema: pageSchema, ...read }, list('professionals'));
  app.post<PostReq>('/admin/professional/chat', { schema: postSchema, ...write }, post('professionals'));
  app.post<SearchReq>('/admin/professional/chat/search', { schema: searchSchema, ...read }, search('professionals'));
  app.get('/admin/professional/chat/people', read, people('professionals'));
  app.get('/admin/professional/chat/references', read, references('professionals'));
  app.post('/admin/professional/chat/references/dismiss', write, dismiss('professionals'));
  app.get('/admin/professional/chat/bookmarks', read, bookmarks('professionals'));
  app.get<IdReq>('/admin/professional/chat/:id', { schema: idParams, ...read }, single('professionals'));
  app.get<IdReq>('/admin/professional/chat/:id/replies', { schema: idParams, ...read }, replies('professionals'));
  app.patch<EditReq>('/admin/professional/chat/:id', { schema: editSchema, ...write }, edit('professionals'));
  app.delete<IdReq>('/admin/professional/chat/:id', { schema: idParams, ...write }, remove('professionals'));
  app.post<MarkReq>('/admin/professional/chat/:id/bookmark', { schema: bookmarkSchema, ...write }, setBookmark('professionals'));
  app.post<UnmarkReq>('/admin/professional/chat/:id/bookmark/delete', { schema: idParams, ...write }, removeBookmark('professionals'));

  // The chat operators and labor organizers share.
  app.get<PageReq>('/admin/shared-chat', { schema: pageSchema, ...read }, list('shared'));
  app.post<PostReq>('/admin/shared-chat', { schema: postSchema, ...write }, post('shared'));
  app.post<SearchReq>('/admin/shared-chat/search', { schema: searchSchema, ...read }, search('shared'));
  app.get('/admin/shared-chat/people', read, people('shared'));
  app.get('/admin/shared-chat/references', read, references('shared'));
  app.post('/admin/shared-chat/references/dismiss', write, dismiss('shared'));
  app.get('/admin/shared-chat/bookmarks', read, bookmarks('shared'));
  app.get<IdReq>('/admin/shared-chat/:id', { schema: idParams, ...read }, single('shared'));
  app.get<IdReq>('/admin/shared-chat/:id/replies', { schema: idParams, ...read }, replies('shared'));
  app.patch<EditReq>('/admin/shared-chat/:id', { schema: editSchema, ...write }, edit('shared'));
  app.delete<IdReq>('/admin/shared-chat/:id', { schema: idParams, ...write }, remove('shared'));
  app.post<MarkReq>('/admin/shared-chat/:id/bookmark', { schema: bookmarkSchema, ...write }, setBookmark('shared'));
  app.post<UnmarkReq>('/admin/shared-chat/:id/bookmark/delete', { schema: idParams, ...write }, removeBookmark('shared'));
}
