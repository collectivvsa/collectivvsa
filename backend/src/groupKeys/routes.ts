// The group key's routes. A member reaches them through their own member record, the organizer included.
// The server checks the form of each sealed value and who may store or read it, never the cryptography.
import type { FastifyInstance } from 'fastify';
import { enqueueKeyWaitingCheck, enqueueMemberNotice } from '../notifications/queue.js';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { msUntilNextRosterMark, msUntilShownAtRosterMark, rosterVisibleAsOf } from '../participants/repository.js';
import { isLead } from '../auth/lead.js';
import { publishCommitted } from '../realtime/publish.js';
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
  newestEpoch,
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
import { GRANT_BODY_LIMIT, hasSecondHalf, HANDED_OVER_MAX, nameSecondHalves, HANDED_OVER_PATTERN, OWN_COPY_PATTERN, RENEWAL_BODY_LIMIT } from '../secondKeys/repository.js';

const LOCKED = '^v1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$';
const PROOF = '^[A-Za-z0-9_-]{43}$';

// A request for the key is shown to members' apps, and can be answered, from the next one-minute step, or
// the member lists' step when that is shorter. A renewal falling due still waits for the member lists'
// boundary.
export const KEY_REQUEST_STEP_MS = 60_000;
export function keyRequestWindowMs(config: Pick<Config, 'rosterVisibilityWindowMs'>): number {
  return Math.min(KEY_REQUEST_STEP_MS, config.rosterVisibilityWindowMs);
}

export async function registerGroupKeyRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'group-key-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // A member's own view: every epoch with its locked invite words' secret, their own copies, their latest
  // request and its answers, copies a renewal left for them, and whether their app may renew or restart
  // the key. Asked again, it can leave out the epochs and copies the app already holds.
  app.get<{ Params: { id: string }; Querystring: { since?: number } }>(
    '/initiatives/:id/group-keys',
    {
      preHandler: requireAuth(config),
      schema: { querystring: { type: 'object', additionalProperties: false, properties: { since: { type: 'integer', minimum: 0 } } } },
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const since = request.query.since ?? null;
      const [epochs, grants, latest, own, live, newest] = await Promise.all([
        listEpochs(app.db, request.params.id, since),
        myGrants(app.db, request.params.id, me, since),
        myLatestRequest(app.db, me),
        ownEpochs(app.db, request.params.id, me),
        liveEpochs(app.db, request.params.id),
        newestEpoch(app.db, request.params.id),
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
        canRestart: newest !== null && live.length === 0 && (await isLead(app.db, request.auth, request.params.id)),
        advanceRequest: await hasAdvanceRequest(app.db, me),
        renewalCopies: await myRenewalCopies(app.db, request.params.id, me),
        newestEpoch: newest,
        ...((await hasSecondHalf(app.db, me)) ? { secondHalf: true } : {}),
      };
    },
  );

  // A member's app holding an epoch asks in advance for the next one, with its invite words proof.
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

  // The other members' advance requests, only to an app holding the newest live epoch while a renewal is
  // due.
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
    return { requests: await nameSecondHalves(app.db, initiativeId, await advanceRequestsForRenewal(app.db, initiativeId, me), (r) => r.publicKey) };
  });

  // A member's app stores its own copies, each in an own-copy form that only that member can open.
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
                properties: { epoch: { type: 'integer', minimum: 1 }, sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 } },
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

  // The first epoch, by the app of the organizer or a co-organizer: the invite words' secret locked under
  // the new key and the maker's own copy. Other members are refused and wait for it.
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
            sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 },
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

  // The next epoch, once due: the invite words' secret locked under the new key, the maker's own copy, and
  // a copy in the tagged hand-over form for each member who asked in advance.
  app.post<{
    Params: { id: string };
    Body: { epoch: number; inviteSecretLocked: string; sealedKey: string; copies?: Array<{ handle: string; sealedKey: string }> };
  }>(
    '/initiatives/:id/group-keys/epochs',
    {
      bodyLimit: RENEWAL_BODY_LIMIT,
      schema: {
        body: {
          type: 'object',
          required: ['epoch', 'inviteSecretLocked', 'sealedKey'],
          additionalProperties: false,
          properties: {
            epoch: { type: 'integer', minimum: 2 },
            inviteSecretLocked: { type: 'string', pattern: LOCKED, maxLength: 512 },
            sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 },
            copies: {
              type: 'array',
              maxItems: 5000,
              items: {
                type: 'object',
                required: ['handle', 'sealedKey'],
                additionalProperties: false,
                properties: { handle: { type: 'string', minLength: 1, maxLength: 32 }, sealedKey: { type: 'string', pattern: HANDED_OVER_PATTERN, maxLength: HANDED_OVER_MAX } },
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
      await publishCommitted(app.redis, request.log, request.params.id, { type: 'group_keys_renewed' }, 'all', 'a group key renewal');
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  // A fresh key with new invite words, by the organizer or a co-organizer, whose standing is checked in
  // the same transaction as the write, and only while no member who can sign in holds any epoch.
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
            sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 },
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
      await publishCommitted(app.redis, request.log, request.params.id, { type: 'group_keys_renewed' }, 'all', 'a group key renewal');
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  // A member who lacks a live epoch asks for the key. A check is queued so the organizers are reminded, at
  // most once a day, if a request still waits unanswered after half an hour or more. The job carries only
  // the group's id.
  app.post<{ Params: { id: string }; Body: { proof: string; wordsLocked: string } }>(
    '/initiatives/:id/group-keys/request',
    {
      schema: {
        body: {
          type: 'object',
          required: ['proof', 'wordsLocked'],
          additionalProperties: false,
          properties: { proof: { type: 'string', pattern: PROOF }, wordsLocked: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 } },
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

  // The waiting requests, only to a member's app that holds an epoch. Every caller is told when the next
  // step falls, so the app knows when to look again.
  app.get<{ Params: { id: string } }>('/initiatives/:id/group-keys/requests', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    const me = await memberParticipantId(app.db, request.auth, initiativeId);
    if (!me) {
      reply.code(403);
      return { error: 'not_a_member' };
    }
    const nextMarkInMs = msUntilNextRosterMark(keyRequestWindowMs(config));
    if (!(await hasStanding(app.db, initiativeId, me))) return { requests: [], nextMarkInMs };
    const waiting = await waitingRequests(app.db, initiativeId, rosterVisibleAsOf(keyRequestWindowMs(config)), me);
    return { requests: await nameSecondHalves(app.db, initiativeId, waiting, (r) => r.publicKey), nextMarkInMs };
  });

  // A member's app holding an epoch grants a request, with copies in the tagged hand-over form, or refuses
  // it.
  app.post<{
    Params: { id: string; rid: string };
    Body: { decision: 'grant'; grants: Array<{ epoch: number; sealedKey: string }>; more?: boolean } | { decision: 'refuse' };
  }>(
    '/initiatives/:id/group-keys/requests/:rid',
    {
      bodyLimit: GRANT_BODY_LIMIT,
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
                properties: { epoch: { type: 'integer', minimum: 1 }, sealedKey: { type: 'string', pattern: HANDED_OVER_PATTERN, maxLength: HANDED_OVER_MAX } },
              },
            },
            more: { type: 'boolean' },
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
        body.decision === 'grant' ? { decision: 'grant', grants: body.grants, more: 'more' in body && body.more === true } : { decision: 'refuse' },
      );
      if (outcome === 'not_found') {
        reply.code(404);
        return { error: 'request_not_found' };
      }
      if (outcome === 'incomplete') {
        reply.code(409);
        return { error: 'grants_incomplete' };
      }
      // On the first grant to someone who held no copy yet, a notice is queued to tell them, by their own
      // channels, that their device has the group's keys. Queued after the answer is stored, and never
      // failing it.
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
