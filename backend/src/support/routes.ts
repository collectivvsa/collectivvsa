// The member's side of support: their own thread with the operators, their own with labor organizers,
// and their report and takedown threads. Who is asking always comes from the session. A member whose posting
// is off can still write.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import type { AccessTokenClaims } from '../auth/jwt.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { enqueueOperatorAlert } from '../notifications/queue.js';
import { isInitiativeFrozen, mutateUnlessInitiativeFrozen, mutateUnlessInitiativeClosing } from '../initiatives/repository.js';
import {
  deleteMemberMessage,
  editMemberMessage,
  getThreadForMember,
  sendMemberMessage,
  DEFAULT_THREAD_LIMIT,
  MAX_THREAD_LIMIT,
  listReportThreadsForMember,
  reportThreadBelongsTo,
  getReportThreadForMember,
  sendReportThreadMessage,
  type StandingKind,
  type SupportOwnerRole,
  advanceReportThreadRead,
} from './repository.js';

const MAX_BODY = 4000;

const readSchema = {
  body: {
    type: 'object',
    required: ['at'],
    additionalProperties: false,
    properties: { at: { type: 'string', format: 'date-time' } },
  },
  params: {
    type: 'object',
    required: ['handle'],
    properties: { handle: { type: 'string' } },
  },
} as const;

const threadQuerySchema = {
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const sendSchema = {
  body: {
    type: 'object',
    required: ['body'],
    additionalProperties: false,
    properties: { body: { type: 'string', minLength: 1, maxLength: MAX_BODY } },
  },
} as const;

interface SendBody {
  body: string;
}

type PageReq = { Querystring: { limit?: number; beforeCreatedAt?: string; beforeId?: string; afterCreatedAt?: string; afterId?: string } };
type SendReq = { Body: SendBody };
type EditReq = { Params: { id: string }; Body: SendBody };
type DeleteReq = { Params: { id: string } };

type MemberSession = AccessTokenClaims & { role: SupportOwnerRole };

// Members and organizers of the group only. Each person's sends and read marks are limited per
// account.
export async function registerSupportRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const sendRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'support-send', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  const readMarkRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'support-read-mark', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  const membersOnly = (auth: AccessTokenClaims | undefined): auth is MemberSession =>
    auth !== undefined && (auth.role === 'participant' || auth.role === 'organizer');
  const MEMBERS_ONLY = { error: 'members_only' };
  const keyFor = (auth: MemberSession, kind: StandingKind, viewerParticipantId: string | null) => ({
    initiativeId: auth.initiativeId,
    ownerRole: auth.role,
    participantId: auth.role === 'participant' ? auth.subjectId : null,
    viewerParticipantId,
    kind,
  });

  // Sends a message in the caller's own thread. Refused once the group's closing has begun, and allowed
  // while the group is frozen or under a legal hold. A message to the labor organizers is refused
  // while that feature is off, as it is in production.
  const send = (kind: StandingKind) => async (request: FastifyRequest<SendReq>, reply: FastifyReply) => {
    const auth = request.auth;
    if (!membersOnly(auth)) {
      reply.code(403);
      return MEMBERS_ONLY;
    }
    if (kind === 'professional' && !config.professionalOrganizersEnabled) {
      reply.code(403);
      return { error: 'labor_organizers_unavailable' };
    }
    const body = request.body.body.trim();
    if (!body) {
      reply.code(400);
      return { error: 'empty_message' };
    }
    const sent = await mutateUnlessInitiativeClosing(app.db, auth.initiativeId, async (client) => {
      const viewerParticipantId = await memberParticipantId(client, auth, auth.initiativeId);
      if (!viewerParticipantId) return 'superseded' as const;
      return sendMemberMessage(client, keyFor(auth, kind, viewerParticipantId), body, app.keyManager);
    });
    if (sent === 'closing') {
      reply.code(409);
      return { error: 'initiative_closing' };
    }
    if (sent === 'superseded') {
      reply.code(403);
      return { error: 'session_superseded' };
    }
    // When the member's message makes their conversation wait for a reply, whoever answers that kind of
    // conversation and chose it is emailed that one is waiting, and nothing else.
    if (sent.startedWaiting) {
      await enqueueOperatorAlert(app.notificationQueue, kind === 'professional' ? 'professional' : 'contact_us').catch((err) =>
        app.log.warn({ err }, 'operator alert not queued'),
      );
    }
    reply.code(201);
    return { message: sent.message };
  };

  // Pages of the caller's own thread, decrypted for them.
  const read = (kind: StandingKind) => async (request: FastifyRequest<PageReq>, reply: FastifyReply) => {
    const auth = request.auth;
    if (!membersOnly(auth)) {
      reply.code(403);
      return MEMBERS_ONLY;
    }
    const { limit, beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
    const before = beforeCreatedAt && beforeId ? { createdAt: new Date(beforeCreatedAt), id: beforeId } : undefined;
    const after = afterCreatedAt && afterId ? { createdAt: new Date(afterCreatedAt), id: afterId } : undefined;
    const messages = await getThreadForMember(
      app.db,
      keyFor(auth, kind, await memberParticipantId(app.db, auth, auth.initiativeId)),
      app.keyManager,
      { limit: limit ?? DEFAULT_THREAD_LIMIT, before, after },
    );
    return { messages };
  };

  // A member may delete only their own messages. Deleting is refused while the group is frozen, under a
  // legal hold or closing.
  const remove = (kind: StandingKind) => async (request: FastifyRequest<DeleteReq>, reply: FastifyReply) => {
    const auth = request.auth;
    if (!membersOnly(auth)) {
      reply.code(403);
      return MEMBERS_ONLY;
    }
    if (await isInitiativeFrozen(app.db, auth.initiativeId)) {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if (!UUID_RE.test(request.params.id)) {
      reply.code(404);
      return { error: 'not_found' };
    }
    const viewerParticipantId = await memberParticipantId(app.db, auth, auth.initiativeId);
    const ok = await mutateUnlessInitiativeFrozen(app.db, auth.initiativeId, (client) =>
      deleteMemberMessage(client, keyFor(auth, kind, viewerParticipantId), request.params.id, app.keyManager),
    );
    if (ok === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if (!ok) {
      reply.code(404);
      return { error: 'not_found' };
    }
    reply.code(204);
    return undefined;
  };

  // Editing follows the same rules, and an edit is marked with its time.
  const edit = (kind: StandingKind) => async (request: FastifyRequest<EditReq>, reply: FastifyReply) => {
    const auth = request.auth;
    if (!membersOnly(auth)) {
      reply.code(403);
      return MEMBERS_ONLY;
    }
    if (await isInitiativeFrozen(app.db, auth.initiativeId)) {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    const body = request.body.body.trim();
    if (!body) {
      reply.code(400);
      return { error: 'empty_message' };
    }
    if (!UUID_RE.test(request.params.id)) {
      reply.code(404);
      return { error: 'not_found' };
    }
    const viewerParticipantId = await memberParticipantId(app.db, auth, auth.initiativeId);
    const message = await mutateUnlessInitiativeFrozen(app.db, auth.initiativeId, (client) =>
      editMemberMessage(client, keyFor(auth, kind, viewerParticipantId), request.params.id, body, app.keyManager),
    );
    if (message === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if (!message) {
      reply.code(404);
      return { error: 'not_found' };
    }
    return { message };
  };

  // The caller's own conversation with the operators.
  app.get<PageReq>('/support/messages', { schema: threadQuerySchema, preHandler: requireAuth(config) }, read('member'));
  app.post<SendReq>('/support/messages', { schema: sendSchema, preHandler: [requireAuth(config), sendRateLimit] }, send('member'));
  app.post<EditReq>('/support/messages/:id/edit', { schema: sendSchema, preHandler: [requireAuth(config), sendRateLimit] }, edit('member'));
  app.post<DeleteReq>('/support/messages/:id/delete', { preHandler: [requireAuth(config), sendRateLimit] }, remove('member'));

  // The caller's own conversation with labor organizers, which the operators do not read.
  app.get<PageReq>('/support/professional/messages', { schema: threadQuerySchema, preHandler: requireAuth(config) }, read('professional'));
  app.post<SendReq>('/support/professional/messages', { schema: sendSchema, preHandler: [requireAuth(config), sendRateLimit] }, send('professional'));
  app.post<EditReq>('/support/professional/messages/:id/edit', { schema: sendSchema, preHandler: [requireAuth(config), sendRateLimit] }, edit('professional'));
  app.post<DeleteReq>('/support/professional/messages/:id/delete', { preHandler: [requireAuth(config), sendRateLimit] }, remove('professional'));

  // A member's report and takedown threads. Every route that names a thread by handle first checks it
  // is the caller's own, and answers someone else's handle as if it did not exist.
  app.get('/support/report-threads', { preHandler: requireAuth(config) }, async (request, reply) => {
    const auth = request.auth;
    if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
      reply.code(403);
      return { error: 'members_only' };
    }
    const { threads, hasMore } = await listReportThreadsForMember(app.db, {
      initiativeId: auth.initiativeId,
      ownerRole: auth.role,
      participantId: auth.role === 'participant' ? auth.subjectId : null,
      viewerParticipantId: await memberParticipantId(app.db, auth, auth.initiativeId),
    }, app.keyManager);
    return { threads, hasMore };
  });

  app.get<{ Params: { handle: string }; Querystring: { limit?: number; beforeCreatedAt?: string; beforeId?: string; afterCreatedAt?: string; afterId?: string } }>(
    '/support/report-threads/:handle',
    { schema: threadQuerySchema, preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const { handle } = request.params;
      if (!UUID_RE.test(handle)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const key = {
        initiativeId: auth.initiativeId,
        ownerRole: auth.role as SupportOwnerRole,
        participantId: auth.role === 'participant' ? auth.subjectId : null,
        viewerParticipantId: await memberParticipantId(app.db, auth, auth.initiativeId),
      };
      if (!(await reportThreadBelongsTo(app.db, handle, key, app.keyManager))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const { limit, beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
      const before = beforeCreatedAt && beforeId ? { createdAt: new Date(beforeCreatedAt), id: beforeId } : undefined;
      const after = afterCreatedAt && afterId ? { createdAt: new Date(afterCreatedAt), id: afterId } : undefined;
      const messages = await getReportThreadForMember(app.db, handle, app.keyManager, {
        limit: limit ?? DEFAULT_THREAD_LIMIT,
        before,
        after,
      });
      return { messages };
    },
  );

  // A reply in one of those threads is refused once the group's closing has begun.
  app.post<{ Params: { handle: string }; Body: SendBody }>(
    '/support/report-threads/:handle/messages',
    { schema: sendSchema, preHandler: [requireAuth(config), sendRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const body = request.body.body.trim();
      if (!body) {
        reply.code(400);
        return { error: 'empty_message' };
      }
      const { handle } = request.params;
      if (!UUID_RE.test(handle)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const key = {
        initiativeId: auth.initiativeId,
        ownerRole: auth.role as SupportOwnerRole,
        participantId: auth.role === 'participant' ? auth.subjectId : null,
        viewerParticipantId: await memberParticipantId(app.db, auth, auth.initiativeId),
      };
      if (!(await reportThreadBelongsTo(app.db, handle, key, app.keyManager))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const message = await mutateUnlessInitiativeClosing(app.db, auth.initiativeId, (client) =>
        sendReportThreadMessage(client, handle, body, app.keyManager),
      );
      if (message === 'closing') {
        reply.code(409);
        return { error: 'initiative_closing' };
      }
      if (!message) {
        reply.code(404);
        return { error: 'not_found' };
      }
      reply.code(201);
      return { message };
    },
  );
  // Moves the member's read point in one of those threads forward.
  app.post<{ Params: { handle: string }; Body: { at: string } }>(
    '/support/report-threads/:handle/read',
    { schema: readSchema, preHandler: [requireAuth(config), readMarkRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const { handle } = request.params;
      if (!UUID_RE.test(handle)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const key = {
        initiativeId: auth.initiativeId,
        ownerRole: auth.role as SupportOwnerRole,
        participantId: auth.role === 'participant' ? auth.subjectId : null,
        viewerParticipantId: await memberParticipantId(app.db, auth, auth.initiativeId),
      };
      if (!(await reportThreadBelongsTo(app.db, handle, key, app.keyManager))) {
        reply.code(404);
        return { error: 'not_found' };
      }
      return { readAt: await advanceReportThreadRead(app.db, handle, key, request.body.at, app.keyManager) };
    },
  );
}
