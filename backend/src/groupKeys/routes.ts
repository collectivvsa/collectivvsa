import type { FastifyInstance } from 'fastify';
import { enqueueKeyWaitingCheck, enqueueMemberNotice } from '../notifications/queue.js';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { msUntilNextRosterMark, msUntilShownAtRosterMark, rosterVisibleAsOf } from '../participants/repository.js';
import { isLead } from '../auth/lead.js';
import {
  advanceRequestsForRenewal,
  answerRequest,
  askForGroupKey,
  createFirstEpoch,
  hasStanding,
  hasAdvanceRequest,
  holdsEveryLiveEpoch,
  ownEpochs,
  liveEpochs,
  listEpochs,
  makeNextEpoch,
  myGrants,
  myLatestRequest,
  myRenewalCopies,
  renewalDue,
  restartGroupKey,
  storeAdvanceRequest,
  storeOwnCopies,
  waitingRequests,
} from './repository.js';

const HANDED_OVER = '^v2\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}$';
const OWN = '^s1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$';
const LOCKED = '^v1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$';
const PROOF = '^[A-Za-z0-9_-]{43}$';

export const KEY_REQUEST_STEP_MS = 60_000;
export function keyRequestWindowMs(config: Pick<Config, 'rosterVisibilityWindowMs'>): number {
  return Math.min(KEY_REQUEST_STEP_MS, config.rosterVisibilityWindowMs);
}

export async function registerGroupKeyRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'group-key-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  app.get<{ Params: { id: string } }>('/initiatives/:id/group-keys', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await memberParticipantId(app.db, request.auth, request.params.id);
    if (!me) {
      reply.code(403);
      return { error: 'not_a_member' };
    }
    const [epochs, grants, latest, own, live] = await Promise.all([
      listEpochs(app.db, request.params.id),
      myGrants(app.db, request.params.id, me),
      myLatestRequest(app.db, me),
      ownEpochs(app.db, request.params.id, me),
      liveEpochs(app.db, request.params.id),
    ]);
    const newestLive = live.at(-1);
    const holds = newestLive !== undefined && own.includes(newestLive);
    return {
      epochs,
      grants,
      liveEpochs: live,
      request: latest
        ? {
            status: latest.status, createdAt: latest.createdAt.toISOString(), wordsLocked: latest.wordsLocked, answers: latest.answers,
            visibleInMs: latest.status === 'waiting' ? msUntilShownAtRosterMark(latest.createdAt, keyRequestWindowMs(config)) : null,
          }
        : null,
      renewDue: holds && (await renewalDue(app.db, request.params.id, rosterVisibleAsOf(config.rosterVisibilityWindowMs))),
      canRestart: epochs.length > 0 && live.length === 0 && (await isLead(app.db, request.auth, request.params.id)),
      advanceRequest: await hasAdvanceRequest(app.db, me),
      renewalCopies: await myRenewalCopies(app.db, request.params.id, me),
    };
  });

  app.put<{ Params: { id: string }; Body: { proof: string } }>(
    '/initiatives/:id/group-keys/advance-request',
    {
      schema: { body: { type: 'object', required: ['proof'], additionalProperties: false, properties: { proof: { type: 'string', pattern: PROOF } } } },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const outcome = await storeAdvanceRequest(app.db, request.params.id, me, request.body.proof);
      if (outcome === 'no_standing') {
        reply.code(403);
        return { error: 'no_group_key' };
      }
      if (outcome !== 'stored') {
        reply.code(409);
        return { error: outcome };
      }
      return { stored: true };
    },
  );

  app.get<{ Params: { id: string } }>('/initiatives/:id/group-keys/advance-requests', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    const me = await memberParticipantId(app.db, request.auth, initiativeId);
    if (!me) {
      reply.code(403);
      return { error: 'not_a_member' };
    }
    const [live, own] = await Promise.all([liveEpochs(app.db, initiativeId), ownEpochs(app.db, initiativeId, me)]);
    const newestLive = live.at(-1);
    if (newestLive === undefined || !own.includes(newestLive)) {
      reply.code(403);
      return { error: 'no_group_key' };
    }
    if (!(await renewalDue(app.db, initiativeId, rosterVisibleAsOf(config.rosterVisibilityWindowMs)))) {
      reply.code(409);
      return { error: 'renewal_not_due' };
    }
    return { requests: await advanceRequestsForRenewal(app.db, initiativeId, me) };
  });

  app.put<{ Params: { id: string }; Body: { copies: Array<{ epoch: number; sealedKey: string }> } }>(
    '/initiatives/:id/group-keys/mine',
    {
      schema: {
        body: {
          type: 'object',
          required: ['copies'],
          additionalProperties: false,
          properties: {
            copies: {
              type: 'array',
              minItems: 1,
              maxItems: 1000,
              items: {
                type: 'object',
                required: ['epoch', 'sealedKey'],
                additionalProperties: false,
                properties: { epoch: { type: 'integer', minimum: 1 }, sealedKey: { type: 'string', pattern: OWN, maxLength: 512 } },
              },
            },
          },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const outcome = await storeOwnCopies(app.db, request.params.id, me, request.body.copies);
      if (outcome !== 'stored') {
        reply.code(409);
        return { error: outcome };
      }
      return { stored: request.body.copies.length };
    },
  );

  app.post<{ Params: { id: string }; Body: { inviteSecretLocked: string; sealedKey: string } }>(
    '/initiatives/:id/group-keys',
    {
      schema: {
        body: {
          type: 'object',
          required: ['inviteSecretLocked', 'sealedKey'],
          additionalProperties: false,
          properties: {
            inviteSecretLocked: { type: 'string', pattern: LOCKED, maxLength: 512 },
            sealedKey: { type: 'string', pattern: OWN, maxLength: 512 },
          },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const outcome = await createFirstEpoch(app.db, request.params.id, me, request.body, (client) => isLead(client, request.auth, request.params.id));
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'leads_only' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'exists' ? 'group_key_exists' : 'no_public_key' };
      }
      reply.code(201);
      return { epoch: 1 };
    },
  );

  app.post<{
    Params: { id: string };
    Body: { epoch: number; inviteSecretLocked: string; sealedKey: string; copies?: Array<{ handle: string; sealedKey: string }> };
  }>(
    '/initiatives/:id/group-keys/epochs',
    {
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        body: {
          type: 'object',
          required: ['epoch', 'inviteSecretLocked', 'sealedKey'],
          additionalProperties: false,
          properties: {
            epoch: { type: 'integer', minimum: 2 },
            inviteSecretLocked: { type: 'string', pattern: LOCKED, maxLength: 512 },
            sealedKey: { type: 'string', pattern: OWN, maxLength: 512 },
            copies: {
              type: 'array',
              maxItems: 5000,
              items: {
                type: 'object',
                required: ['handle', 'sealedKey'],
                additionalProperties: false,
                properties: { handle: { type: 'string', minLength: 1, maxLength: 32 }, sealedKey: { type: 'string', pattern: HANDED_OVER, maxLength: 600 } },
              },
            },
          },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const { copies, ...next } = request.body;
      const outcome = await makeNextEpoch(app.db, request.params.id, me, rosterVisibleAsOf(config.rosterVisibilityWindowMs), next, copies ?? []);
      if (outcome === 'no_standing') {
        reply.code(403);
        return { error: 'no_group_key' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'not_due' ? 'renewal_not_due' : 'epoch_not_next' };
      }
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  app.post<{ Params: { id: string }; Body: { epoch: number; inviteSecretLocked: string; sealedKey: string } }>(
    '/initiatives/:id/group-keys/restart',
    {
      schema: {
        body: {
          type: 'object',
          required: ['epoch', 'inviteSecretLocked', 'sealedKey'],
          additionalProperties: false,
          properties: {
            epoch: { type: 'integer', minimum: 2 },
            inviteSecretLocked: { type: 'string', pattern: LOCKED, maxLength: 512 },
            sealedKey: { type: 'string', pattern: OWN, maxLength: 512 },
          },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const client = await app.db.connect();
      try {
        await client.query('begin');
        if (!(await isLead(client, request.auth, initiativeId))) {
          await client.query('rollback');
          reply.code(403);
          return { error: 'not_a_lead' };
        }
        const outcome = await restartGroupKey(client, initiativeId, me, request.body);
        if (outcome !== 'made') {
          await client.query('rollback');
          reply.code(409);
          return {
            error: outcome === 'held' ? 'group_key_held' : outcome === 'none' ? 'no_group_key' : outcome === 'not_next' ? 'epoch_not_next' : 'no_public_key',
          };
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  app.post<{ Params: { id: string }; Body: { proof: string; wordsLocked: string } }>(
    '/initiatives/:id/group-keys/request',
    {
      schema: {
        body: {
          type: 'object',
          required: ['proof', 'wordsLocked'],
          additionalProperties: false,
          properties: { proof: { type: 'string', pattern: PROOF }, wordsLocked: { type: 'string', pattern: OWN, maxLength: 512 } },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      if ((await listEpochs(app.db, initiativeId)).length === 0) {
        reply.code(409);
        return { error: 'no_group_key' };
      }
      if (await holdsEveryLiveEpoch(app.db, initiativeId, me)) {
        reply.code(409);
        return { error: 'already_held' };
      }
      const outcome = await askForGroupKey(app.db, initiativeId, me, { proof: request.body.proof, wordsLocked: request.body.wordsLocked });
      if (outcome === 'asked') {
        await enqueueKeyWaitingCheck(app.notificationQueue, initiativeId).catch((err) => app.log.warn({ err }, 'key-waiting check not queued'));
      }
      if (outcome !== 'asked') {
        reply.code(409);
        return { error: outcome };
      }
      reply.code(201);
      return { status: 'waiting' };
    },
  );

  app.get<{ Params: { id: string } }>('/initiatives/:id/group-keys/requests', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    const me = await memberParticipantId(app.db, request.auth, initiativeId);
    if (!me) {
      reply.code(403);
      return { error: 'not_a_member' };
    }
    const nextMarkInMs = msUntilNextRosterMark(keyRequestWindowMs(config));
    if (!(await hasStanding(app.db, initiativeId, me))) return { requests: [], nextMarkInMs };
    return { requests: await waitingRequests(app.db, initiativeId, rosterVisibleAsOf(keyRequestWindowMs(config)), me), nextMarkInMs };
  });

  app.post<{
    Params: { id: string; rid: string };
    Body: { decision: 'grant'; grants: Array<{ epoch: number; sealedKey: string }> } | { decision: 'refuse' };
  }>(
    '/initiatives/:id/group-keys/requests/:rid',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'rid'],
          properties: {
            id: { type: 'string' },
            rid: { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' },
          },
        },
        body: {
          type: 'object',
          required: ['decision'],
          additionalProperties: false,
          properties: {
            decision: { type: 'string', enum: ['grant', 'refuse'] },
            grants: {
              type: 'array',
              minItems: 1,
              maxItems: 1000,
              items: {
                type: 'object',
                required: ['epoch', 'sealedKey'],
                additionalProperties: false,
                properties: { epoch: { type: 'integer', minimum: 1 }, sealedKey: { type: 'string', pattern: HANDED_OVER, maxLength: 600 } },
              },
            },
          },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId, rid } = request.params;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      if (!(await hasStanding(app.db, initiativeId, me))) {
        reply.code(403);
        return { error: 'no_group_key' };
      }
      const body = request.body;
      if (body.decision === 'grant' && !('grants' in body && body.grants)) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const outcome = await answerRequest(
        app.db,
        initiativeId,
        rid,
        me,
        rosterVisibleAsOf(keyRequestWindowMs(config)),
        body.decision === 'grant' ? { decision: 'grant', grants: body.grants } : { decision: 'refuse' },
      );
      if (outcome === 'not_found') {
        reply.code(404);
        return { error: 'request_not_found' };
      }
      if (outcome === 'incomplete') {
        reply.code(409);
        return { error: 'grants_incomplete' };
      }
      if (outcome === 'granted') {
        try {
          const { rows } = await app.db.query<{ grants: number; held: number }>(
            `select (select count(*) from group_key_answers where request_id = $1 and decision = 'grant')::int as grants,
                    (select count(*) from group_key_grants g join group_key_requests r on r.participant_id = g.participant_id
                      where r.id = $1 and g.public_key = r.public_key)::int as held`,
            [rid],
          );
          if (rows[0]?.grants === 1 && rows[0].held === 0) {
            await enqueueMemberNotice(app.notificationQueue, { initiativeId, notice: 'key_arrived', ref: rid });
          }
        } catch (err) {
          app.log.warn({ err }, 'key arrival notice not queued');
        }
      }
      return { status: outcome };
    },
  );
}
