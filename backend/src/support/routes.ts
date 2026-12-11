// The member's side of support: their own thread with the operators, and their report and takedown
// threads. Who is asking always comes from the session. A member whose posting is off can still write.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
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

// Members and organizers of the group only. Each person's sends and read marks are limited per
// account.
export async function registerSupportRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const sendRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'support-send', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  const readMarkRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'support-read-mark', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // Sends a message in the caller's own thread. Refused once the group's closing has begun, and allowed
  // while the group is frozen or under a legal hold.
  app.post<{ Body: SendBody }>(
    '/support/messages',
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
      const ownerRole: SupportOwnerRole = auth.role;
      const sent = await mutateUnlessInitiativeClosing(app.db, auth.initiativeId, async (client) => {
        const viewerParticipantId = await memberParticipantId(client, auth, auth.initiativeId);
        if (!viewerParticipantId) return 'superseded' as const;
        return sendMemberMessage(
          client,
          {
            initiativeId: auth.initiativeId,
            ownerRole,
            participantId: auth.role === 'participant' ? auth.subjectId : null,
            viewerParticipantId,
          },
          body,
          app.keyManager,
        );
      });
      if (sent === 'closing') {
        reply.code(409);
        return { error: 'initiative_closing' };
      }
      if (sent === 'superseded') {
        reply.code(403);
        return { error: 'session_superseded' };
      }
      // When the member's message makes their conversation wait for a reply, the operators who chose it
      // are emailed that a Contact us conversation is waiting, and nothing else.
      if (sent.startedWaiting) {
        await enqueueOperatorAlert(app.notificationQueue, 'contact_us').catch((err) => app.log.warn({ err }, 'operator alert not queued'));
      }
      reply.code(201);
      return { message: sent.message };
    },
  );

  // Pages of the caller's own thread, decrypted for them.
  app.get<{
    Querystring: { limit?: number; beforeCreatedAt?: string; beforeId?: string; afterCreatedAt?: string; afterId?: string };
  }>(
    '/support/messages',
    { schema: threadQuerySchema, preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const { limit, beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
      const before = beforeCreatedAt && beforeId ? { createdAt: new Date(beforeCreatedAt), id: beforeId } : undefined;
      const after = afterCreatedAt && afterId ? { createdAt: new Date(afterCreatedAt), id: afterId } : undefined;
      const messages = await getThreadForMember(
        app.db,
        {
          initiativeId: auth.initiativeId,
          ownerRole: auth.role,
          participantId: auth.role === 'participant' ? auth.subjectId : null,
          viewerParticipantId: await memberParticipantId(app.db, auth, auth.initiativeId),
        },
        app.keyManager,
        { limit: limit ?? DEFAULT_THREAD_LIMIT, before, after },
      );
      return { messages };
    },
  );

  // A member may delete only their own messages. Deleting is refused while the group is frozen, under a
  // legal hold or closing.
  app.post<{ Params: { id: string } }>(
    '/support/messages/:id/delete',
    { preHandler: [requireAuth(config), sendRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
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
        deleteMemberMessage(
          client,
          {
            initiativeId: auth.initiativeId,
            ownerRole: auth.role,
            participantId: auth.role === 'participant' ? auth.subjectId : null,
            viewerParticipantId,
          },
          request.params.id,
          app.keyManager,
        ),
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
    },
  );

  // Editing follows the same rules, and an edit is marked with its time.
  app.post<{ Params: { id: string }; Body: SendBody }>(
    '/support/messages/:id/edit',
    { schema: sendSchema, preHandler: [requireAuth(config), sendRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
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
        editMemberMessage(
          client,
          {
            initiativeId: auth.initiativeId,
            ownerRole: auth.role,
            participantId: auth.role === 'participant' ? auth.subjectId : null,
            viewerParticipantId,
          },
          request.params.id,
          body,
          app.keyManager,
        ),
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
    },
  );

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
