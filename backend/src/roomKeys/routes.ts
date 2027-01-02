// The organizers' room key routes, for the organizer and accepted co-organizers only. The server checks
// the form of each copy and who may store or read it. Whether a copy is genuine is checked in the
// receiving app.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { rosterVisibleAsOf } from '../participants/repository.js';
import { decryptUsername, sealedNameOf } from '../participants/username.js';
import {
  askForRoomKey,
  createFirstRoomEpoch,
  handOverTarget,
  holdsNewestLiveRoomEpoch,
  isLeadRow,
  leaveRoomHandOver,
  leadsWithoutRoomKey,
  liveRoomEpochs,
  makeNextRoomEpoch,
  myRoomGrants,
  myRoomHandOvers,
  myRoomAdvanceRequest,
  myRoomRequest,
  ownRoomEpochs,
  roomAdvanceRequestsForRenewal,
  storeRoomAdvanceRequest,
  restartRoomKey,
  roomEpochs,
  roomRenewalDue,
  storeOwnRoomCopies,
  waitingRoomRequests,
} from './repository.js';
import { GRANT_BODY_LIMIT, HANDED_OVER_MAX, HANDED_OVER_PATTERN, nameSecondHalves, OWN_COPY_PATTERN } from '../secondKeys/repository.js';

const copiesSchema = (pattern: string) => ({
  type: 'array',
  minItems: 1,
  maxItems: 1000,
  items: {
    type: 'object',
    required: ['epoch', 'sealedKey'],
    additionalProperties: false,
    properties: { epoch: { type: 'integer', minimum: 1 }, sealedKey: { type: 'string', pattern, maxLength: HANDED_OVER_MAX } },
  },
});

export async function registerRoomKeyRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'room-key-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);
  const leadOr403 = async (auth: FastifyRequest['auth'], initiativeId: string, reply: FastifyReply) => {
    const me = await memberParticipantId(app.db, auth, initiativeId);
    if (!me || !(await isLeadRow(app.db, initiativeId, me))) {
      reply.code(403);
      return null;
    }
    return me;
  };

  // The caller's own view. To an app holding a live epoch it also names the other organizers still without
  // the key.
  app.get<{ Params: { id: string } }>('/initiatives/:id/room-keys', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await leadOr403(request.auth, request.params.id, reply);
    if (!me) return { error: 'not_a_lead' };
    const [epochs, grants, handOvers, live, newest, mine] = await Promise.all([
      roomEpochs(app.db, request.params.id),
      myRoomGrants(app.db, request.params.id, me),
      myRoomHandOvers(app.db, request.params.id, me),
      liveRoomEpochs(app.db, request.params.id),
      holdsNewestLiveRoomEpoch(app.db, request.params.id, me),
      myRoomRequest(app.db, request.params.id, me),
    ]);
    const holdsLive = grants.some((g) => live.includes(g.epoch));
    const waitingLeads = holdsLive
      ? await Promise.all(
          (await leadsWithoutRoomKey(app.db, request.params.id, me)).map(async (r) => ({
            handle: r.handle,
            username: await decryptUsername(app.keyManager, r.content_dek_ref, r.username_enc),
            name: await sealedNameOf(app.keyManager, r.content_dek_ref, r.handle, r.username_sealed, r.username_hash_enc),
          })),
        )
      : [];
    return {
      epochs,
      grants,
      handOvers,
      liveEpochs: live,
      waitingLeads,
      canStart: epochs.length === 0,
      renewDue: newest && (await roomRenewalDue(app.db, request.params.id, rosterVisibleAsOf(config.rosterVisibilityWindowMs))),
      canRestart: epochs.length > 0 && live.length === 0,
      request: mine ? { proofEpoch: mine.proofEpoch, createdAt: mine.createdAt.toISOString() } : null,
      advanceRequest: await myRoomAdvanceRequest(app.db, request.params.id, me),
    };
  });

  // An advance request for the next room key, with a proof under an epoch the caller holds.
  app.put<{ Params: { id: string }; Body: { proofEpoch: number; proof: string } }>(
    '/initiatives/:id/room-keys/advance-request',
    {
      schema: {
        body: {
          type: 'object',
          required: ['proofEpoch', 'proof'],
          additionalProperties: false,
          properties: { proofEpoch: { type: 'integer', minimum: 1 }, proof: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' } },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      const outcome = me ? await storeRoomAdvanceRequest(app.db, request.params.id, me, request.body) : 'not_a_lead';
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome !== 'stored') {
        reply.code(409);
        return { error: 'room_key_not_held' };
      }
      return { stored: true };
    },
  );

  // The other organizers' advance requests, only to an app holding the newest live epoch while a renewal
  // is due.
  app.get<{ Params: { id: string } }>('/initiatives/:id/room-keys/advance-requests', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await leadOr403(request.auth, request.params.id, reply);
    if (!me) return { error: 'not_a_lead' };
    if (!(await holdsNewestLiveRoomEpoch(app.db, request.params.id, me))) {
      reply.code(403);
      return { error: 'no_room_key' };
    }
    if (!(await roomRenewalDue(app.db, request.params.id, rosterVisibleAsOf(config.rosterVisibilityWindowMs)))) {
      reply.code(409);
      return { error: 'renewal_not_due' };
    }
    return { requests: await nameSecondHalves(app.db, request.params.id, await roomAdvanceRequestsForRenewal(app.db, request.params.id, me), (r) => r.publicKey) };
  });

  // The next room key, once due, with the maker's own copy and copies for the organizers who asked in
  // advance.
  app.post<{ Params: { id: string }; Body: { epoch: number; sealedKey: string; copies?: Array<{ handle: string; sealedKey: string }> } }>(
    '/initiatives/:id/room-keys/epochs',
    {
      schema: {
        body: {
          type: 'object',
          required: ['epoch', 'sealedKey'],
          additionalProperties: false,
          properties: {
            epoch: { type: 'integer', minimum: 2 },
            sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 },
            copies: {
              type: 'array',
              maxItems: 1000,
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
        return { error: 'no_room_key' };
      }
      const { copies, ...next } = request.body;
      const outcome = await makeNextRoomEpoch(app.db, request.params.id, me, rosterVisibleAsOf(config.rosterVisibilityWindowMs), next, copies ?? []);
      if (outcome === 'no_standing') {
        reply.code(403);
        return { error: 'no_room_key' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'not_due' ? 'renewal_not_due' : 'epoch_not_next' };
      }
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  // A fresh room key, only while no organizer who can sign in holds any epoch.
  app.post<{ Params: { id: string }; Body: { epoch: number; sealedKey: string } }>(
    '/initiatives/:id/room-keys/restart',
    {
      schema: {
        body: {
          type: 'object',
          required: ['epoch', 'sealedKey'],
          additionalProperties: false,
          properties: { epoch: { type: 'integer', minimum: 2 }, sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 } },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      const outcome = me ? await restartRoomKey(app.db, request.params.id, me, request.body) : 'not_a_lead';
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return {
          error: outcome === 'held' ? 'room_key_held' : outcome === 'none' ? 'no_room_key_yet' : outcome === 'not_next' ? 'epoch_not_next' : 'no_public_key',
        };
      }
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  // A request for newer room keys, with a proof under an epoch the caller holds.
  app.post<{ Params: { id: string }; Body: { proofEpoch: number; proof: string } }>(
    '/initiatives/:id/room-keys/request',
    {
      schema: {
        body: {
          type: 'object',
          required: ['proofEpoch', 'proof'],
          additionalProperties: false,
          properties: { proofEpoch: { type: 'integer', minimum: 1 }, proof: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' } },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      const outcome = me ? await askForRoomKey(app.db, request.params.id, me, request.body) : 'not_a_lead';
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome !== 'asked') {
        reply.code(409);
        return { error: outcome === 'not_held' ? 'room_key_not_held' : 'nothing_missing' };
      }
      reply.code(201);
      return { status: 'waiting' };
    },
  );

  // The waiting requests, only to an app holding the newest live epoch. Anyone else is told of none.
  app.get<{ Params: { id: string } }>('/initiatives/:id/room-keys/requests', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await leadOr403(request.auth, request.params.id, reply);
    if (!me) return { error: 'not_a_lead' };
    if (!(await holdsNewestLiveRoomEpoch(app.db, request.params.id, me))) return { requests: [] };
    const waiting = await waitingRoomRequests(app.db, request.params.id, rosterVisibleAsOf(config.rosterVisibilityWindowMs), me);
    return { requests: await nameSecondHalves(app.db, request.params.id, waiting, (r) => r.publicKey) };
  });

  // The room's first key, with the maker's own copy.
  app.post<{ Params: { id: string }; Body: { sealedKey: string } }>(
    '/initiatives/:id/room-keys',
    {
      schema: {
        body: { type: 'object', required: ['sealedKey'], additionalProperties: false, properties: { sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      const outcome = await createFirstRoomEpoch(app.db, request.params.id, me, request.body.sealedKey);
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'exists' ? 'room_key_exists' : 'no_public_key' };
      }
      reply.code(201);
      return { epoch: 1 };
    },
  );

  // An invitee's or another organizer's public key, only to an app that holds a room key epoch.
  app.get<{ Params: { id: string; handle: string } }>(
    '/initiatives/:id/room-keys/public-key/:handle',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const me = await leadOr403(request.auth, request.params.id, reply);
      if (!me) return { error: 'not_a_lead' };
      if ((await ownRoomEpochs(app.db, request.params.id, me)).length === 0) {
        reply.code(403);
        return { error: 'no_room_key' };
      }
      const target = await handOverTarget(app.db, request.params.id, me, request.params.handle);
      if (!target) {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      return (await nameSecondHalves(app.db, request.params.id, [{ publicKey: target.publicKey }], (r) => r.publicKey))[0];
    },
  );

  // A copy left for an invitee or another organizer, in the tagged hand-over form, for epochs the caller
  // holds.
  app.post<{ Params: { id: string }; Body: { handle: string; copies: Array<{ epoch: number; sealedKey: string }> } }>(
    '/initiatives/:id/room-keys/hand-overs',
    {
      bodyLimit: GRANT_BODY_LIMIT,
      schema: {
        body: {
          type: 'object',
          required: ['handle', 'copies'],
          additionalProperties: false,
          properties: { handle: { type: 'string', minLength: 1, maxLength: 32 }, copies: copiesSchema(HANDED_OVER_PATTERN) },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'no_room_key' };
      }
      const outcome = await leaveRoomHandOver(app.db, request.params.id, me, request.body.handle, request.body.copies);
      if (outcome === 'no_standing') {
        reply.code(403);
        return { error: 'no_room_key' };
      }
      if (outcome === 'no_target') {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      if (outcome === 'not_held') {
        reply.code(409);
        return { error: 'room_key_not_held' };
      }
      reply.code(201);
      return { left: request.body.copies.length };
    },
  );

  // The caller's own copies, in the own-copy form, for epochs left for them or already held.
  app.put<{ Params: { id: string }; Body: { copies: Array<{ epoch: number; sealedKey: string }> } }>(
    '/initiatives/:id/room-keys/mine',
    {
      schema: {
        body: { type: 'object', required: ['copies'], additionalProperties: false, properties: { copies: copiesSchema(OWN_COPY_PATTERN) } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      const outcome = await storeOwnRoomCopies(app.db, request.params.id, me, request.body.copies);
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome !== 'stored') {
        reply.code(409);
        return { error: outcome };
      }
      return { stored: request.body.copies.length };
    },
  );
}
