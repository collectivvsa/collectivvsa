// The Verified chat key's routes, for the organizing team and the members it verified in person. Anyone
// else is refused. A verified member's copies and requests are written into their encrypted organizing
// record.
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { isVerifiedMember } from '../auth/verified.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { contentDekRef, isVerifiedMeta, readOwnMeta, writeOwnMeta } from '../noShortcuts/common.js';
import { mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { rosterVisibleAsOf } from '../participants/repository.js';
import { isLeadRow } from '../roomKeys/repository.js';
import {
  createFirstVerifiedEpoch,
  currentMaterial,
  holdsNewestLiveVerifiedEpoch,
  leadVerifiedAdvanceRequest,
  leadVerifiedAdvanceRequestsForRenewal,
  leaveRenewalCopiesForMembers,
  memberVerifiedAdvanceRequests,
  storeLeadVerifiedAdvanceRequest,
  ownLeadRequest,
  leadVerifiedGrants,
  leadVerifiedHandOvers,
  storeLeadVerifiedCopies,
  liveVerifiedEpochs,
  makeNextVerifiedEpoch,
  ownLeadVerifiedEpochs,
  restartVerifiedKey,
  verifiedEpochs,
  verifiedRenewalDue,
  waitingLeadRequests,
  waitingVerifiedRequests,
} from './repository.js';
import { ownRoomEpochs } from '../roomKeys/repository.js';
import { GRANT_BODY_LIMIT, HANDED_OVER_MAX, HANDED_OVER_PATTERN, nameSecondHalves, OWN_COPY_PATTERN, RENEWAL_BODY_LIMIT } from '../secondKeys/repository.js';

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
const nextSchema = {
  body: {
    type: 'object',
    required: ['epoch', 'sealedKey'],
    additionalProperties: false,
    properties: { epoch: { type: 'integer', minimum: 2 }, sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 } },
  },
};

type Copy = { epoch: number; sealedKey: string };

export async function registerVerifiedKeyRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'verified-key-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);
  const km = app.keyManager;
  // Standing is read from the database on each request: on the organizing team, verified in person, or
  // neither.
  const standing = async (request: { auth?: Parameters<typeof memberParticipantId>[1] }, initiativeId: string, reply: FastifyReply) => {
    const me = await memberParticipantId(app.db, request.auth, initiativeId);
    if (me && (await isLeadRow(app.db, initiativeId, me))) return { me, lead: true as const };
    if (me && (await isVerifiedMember(app.db, km, initiativeId, me))) return { me, lead: false as const };
    reply.code(403);
    return null;
  };
  const publicKeyOf = async (participantId: string): Promise<string | null> =>
    (await app.db.query<{ public_key: string | null }>('select public_key from participants where id = $1', [participantId])).rows[0]?.public_key ?? null;

  // The caller's own view: for someone on the team, their copies from the tables, and for a verified
  // member, those in their own record, written for the key now on it.
  app.get<{ Params: { id: string } }>('/initiatives/:id/verified-keys', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    const who = await standing(request, initiativeId, reply);
    if (!who) return { error: 'not_a_reader' };
    const [epochs, live] = await Promise.all([verifiedEpochs(app.db, initiativeId), liveVerifiedEpochs(app.db, initiativeId)]);
    if (who.lead) {
      const [grants, handOvers, newest] = await Promise.all([
        leadVerifiedGrants(app.db, initiativeId, who.me),
        leadVerifiedHandOvers(app.db, initiativeId, who.me),
        holdsNewestLiveVerifiedEpoch(app.db, initiativeId, who.me),
      ]);
      return {
        epochs, grants, handOvers, liveEpochs: live, lead: true,
        canStart: epochs.length === 0,
        canRestart: epochs.length > 0 && live.length === 0,
        renewDue: newest && (await verifiedRenewalDue(app.db, initiativeId, rosterVisibleAsOf(config.rosterVisibilityWindowMs))),
        request: null,
        leadRequest: await (async () => {
          const own = await ownLeadRequest(app.db, initiativeId, who.me);
          return own ? { roomEpoch: own.roomEpoch, createdAt: own.createdAt.toISOString() } : null;
        })(),
        advanceRequest: await leadVerifiedAdvanceRequest(app.db, initiativeId, who.me),
      };
    }
    const dekRef = await contentDekRef(app.db, initiativeId);
    const material = dekRef ? currentMaterial(await readOwnMeta(app.db, km, who.me, dekRef), await publicKeyOf(who.me)) : null;
    return {
      epochs, grants: material?.copies ?? [], handOvers: material?.handOvers ?? [], liveEpochs: live, lead: false,
      canStart: false, canRestart: false, renewDue: false,
      request: material?.request ? { proofEpoch: material.request.proofEpoch, createdAt: material.request.at } : null,
      leadRequest: null,
      advanceRequest: material?.advance ? { proofEpoch: material.advance.proofEpoch } : null,
    };
  });

  // An advance request: from the team with a proof under a room key epoch they hold, from a verified
  // member with a proof under a chat epoch they hold. A verified member's is refused while the group is
  // frozen, held or closing.
  app.put<{ Params: { id: string }; Body: { roomEpoch?: number; proofEpoch?: number; proof: string } }>(
    '/initiatives/:id/verified-keys/advance-request',
    {
      schema: {
        body: {
          type: 'object',
          required: ['proof'],
          additionalProperties: false,
          properties: {
            roomEpoch: { type: 'integer', minimum: 1 },
            proofEpoch: { type: 'integer', minimum: 1 },
            proof: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
          },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const who = await standing(request, initiativeId, reply);
      if (!who) return { error: 'not_a_reader' };
      const { roomEpoch, proofEpoch, proof } = request.body;
      if (who.lead ? roomEpoch === undefined || proofEpoch !== undefined : proofEpoch === undefined || roomEpoch !== undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      if (who.lead) {
        const outcome = await storeLeadVerifiedAdvanceRequest(app.db, initiativeId, who.me, { roomEpoch: roomEpoch!, proof }, (client) => ownRoomEpochs(client, initiativeId, who.me));
        if (outcome !== 'stored') {
          reply.code(outcome === 'not_a_lead' ? 403 : 409);
          return { error: outcome === 'not_a_lead' ? 'not_a_lead' : 'room_key_not_held' };
        }
        return { stored: true };
      }
      const publicKey = await publicKeyOf(who.me);
      const dekRef = await contentDekRef(app.db, initiativeId);
      if (!publicKey || !dekRef) {
        reply.code(409);
        return { error: 'no_public_key' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const meta = await readOwnMeta(client, km, who.me, dekRef);
        if (!isVerifiedMeta(meta)) return 'not_held' as const;
        const material = currentMaterial(meta, publicKey);
        if (!material || !material.copies.some((c) => c.epoch === proofEpoch)) return 'not_held' as const;
        await writeOwnMeta(client, km, who.me, dekRef, { ...meta, verifiedKey: { ...material, advance: { proofEpoch: proofEpoch!, proof } } });
        return 'stored' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome !== 'stored') {
        reply.code(409);
        return { error: 'verified_key_not_held' };
      }
      return { stored: true };
    },
  );

  // Both kinds of advance request, only to an app on the team holding the newest live epoch while a
  // renewal is due.
  app.get<{ Params: { id: string } }>('/initiatives/:id/verified-keys/advance-requests', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    const who = await standing(request, initiativeId, reply);
    if (!who || !who.lead) {
      reply.code(403);
      return { error: 'not_a_lead' };
    }
    if (!(await holdsNewestLiveVerifiedEpoch(app.db, initiativeId, who.me))) {
      reply.code(403);
      return { error: 'no_verified_key' };
    }
    if (!(await verifiedRenewalDue(app.db, initiativeId, rosterVisibleAsOf(config.rosterVisibilityWindowMs)))) {
      reply.code(409);
      return { error: 'renewal_not_due' };
    }
    const dekRef = await contentDekRef(app.db, initiativeId);
    return {
      leadRequests: await nameSecondHalves(app.db, initiativeId, await leadVerifiedAdvanceRequestsForRenewal(app.db, initiativeId, who.me), (r) => r.publicKey),
      requests: await nameSecondHalves(app.db, initiativeId, dekRef ? await memberVerifiedAdvanceRequests(app.db, km, initiativeId, dekRef) : [], (r) => r.publicKey),
    };
  });

  // The chat's first key, by someone on the organizing team, with their own copy.
  app.post<{ Params: { id: string }; Body: { sealedKey: string } }>(
    '/initiatives/:id/verified-keys',
    {
      schema: { body: { type: 'object', required: ['sealedKey'], additionalProperties: false, properties: { sealedKey: { type: 'string', pattern: OWN_COPY_PATTERN, maxLength: 512 } } } },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      const outcome = me ? await createFirstVerifiedEpoch(app.db, request.params.id, me, request.body.sealedKey) : 'not_a_lead';
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'exists' ? 'verified_key_exists' : 'no_public_key' };
      }
      reply.code(201);
      return { epoch: 1 };
    },
  );

  // The next key, once due, with copies for those who asked in advance. Verified members' copies are
  // written into their records afterwards, separately, so a refusal there does not undo the renewal.
  app.post<{ Params: { id: string }; Body: { epoch: number; sealedKey: string; copies?: Array<{ handle: string; sealedKey: string }> } }>(
    '/initiatives/:id/verified-keys/epochs',
    {
      schema: {
        body: {
          ...nextSchema.body,
          properties: {
            ...nextSchema.body.properties,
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
      bodyLimit: RENEWAL_BODY_LIMIT,
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      const { copies: asked, ...next } = request.body;
      const copies = asked ?? [];
      const outcome = me
        ? await makeNextVerifiedEpoch(app.db, initiativeId, me, rosterVisibleAsOf(config.rosterVisibilityWindowMs), next, copies)
        : 'no_standing';
      if (outcome === 'made' && copies.length > 0) {
        const dekRef = await contentDekRef(app.db, initiativeId);
        if (dekRef) {
          await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) => leaveRenewalCopiesForMembers(client, km, initiativeId, dekRef, next.epoch, copies))
            .catch((err: unknown) => request.log.warn({ err }, 'renewed Verified chat key: copies for verified members not left'));
        }
      }
      if (outcome === 'no_standing') {
        reply.code(403);
        return { error: 'no_verified_key' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'not_due' ? 'renewal_not_due' : 'epoch_not_next' };
      }
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  // A fresh key, only while no one on the organizing team who can sign in holds any epoch.
  app.post<{ Params: { id: string }; Body: { epoch: number; sealedKey: string } }>(
    '/initiatives/:id/verified-keys/restart',
    { schema: nextSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      const outcome = me ? await restartVerifiedKey(app.db, request.params.id, me, request.body) : 'not_a_lead';
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'held' ? 'verified_key_held' : outcome === 'none' ? 'no_verified_key_yet' : outcome === 'not_next' ? 'epoch_not_next' : 'no_public_key' };
      }
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  // A team member's request for the key, with a proof over their own public key under a room key epoch
  // they hold. The answering app checks it with its own copy of that room key, which the server does not
  // hold.
  app.post<{ Params: { id: string }; Body: { roomEpoch: number; proof: string } }>(
    '/initiatives/:id/verified-keys/lead-request',
    {
      schema: {
        body: {
          type: 'object',
          required: ['roomEpoch', 'proof'],
          additionalProperties: false,
          properties: { roomEpoch: { type: 'integer', minimum: 1 }, proof: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' } },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me || !(await isLeadRow(app.db, initiativeId, me))) {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (!(await ownRoomEpochs(app.db, initiativeId, me)).includes(request.body.roomEpoch)) {
        reply.code(409);
        return { error: 'room_key_not_held' };
      }
      if (await holdsNewestLiveVerifiedEpoch(app.db, initiativeId, me)) {
        reply.code(409);
        return { error: 'nothing_missing' };
      }
      const publicKey = await publicKeyOf(me);
      if (!publicKey) {
        reply.code(409);
        return { error: 'no_public_key' };
      }
      await app.db.query(
        `insert into verified_key_lead_requests (initiative_id, participant_id, public_key, room_epoch, proof) values ($1, $2, $3, $4, $5)
         on conflict (initiative_id, participant_id)
         do update set public_key = excluded.public_key, room_epoch = excluded.room_epoch, proof = excluded.proof, created_at = now()`,
        [initiativeId, me, publicKey, request.body.roomEpoch, request.body.proof],
      );
      reply.code(201);
      return { status: 'waiting' };
    },
  );

  // Copies an app on the team leaves for epochs it holds, in the tagged hand-over form: in a table for
  // someone on the team, or in a verified member's encrypted record, under the key now on their record.
  app.post<{ Params: { id: string }; Body: { handle: string; copies: Copy[] } }>(
    '/initiatives/:id/verified-keys/hand-overs',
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
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me || !(await isLeadRow(app.db, initiativeId, me))) {
        reply.code(403);
        return { error: 'no_verified_key' };
      }
      const held = await ownLeadVerifiedEpochs(app.db, initiativeId, me);
      if (held.length === 0) {
        reply.code(403);
        return { error: 'no_verified_key' };
      }
      if (request.body.copies.some((c) => !held.includes(c.epoch))) {
        reply.code(409);
        return { error: 'verified_key_not_held' };
      }
      const { rows: target } = await app.db.query<{ id: string; public_key: string | null; lead: boolean }>(
        `select id, public_key, (is_organizer or co_organizer_state = 'accepted') as lead from participants
          where initiative_id = $1 and handle = $2 and id <> $3`,
        [initiativeId, request.body.handle, me],
      );
      const to = target[0];
      if (!to?.public_key) {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      if (to.lead) {
        const client = await app.db.connect();
        try {
          await client.query('begin');
          await client.query('select 1 from participants where id = $1 for share', [to.id]);
          for (const copy of request.body.copies) {
            await client.query(
              `insert into verified_key_lead_hand_overs (initiative_id, epoch, to_participant_id, to_public_key, sealed_key)
               values ($1, $2, $3, $4, $5)
               on conflict (initiative_id, epoch, to_participant_id)
               do update set to_public_key = excluded.to_public_key, sealed_key = excluded.sealed_key`,
              [initiativeId, copy.epoch, to.id, to.public_key, copy.sealedKey],
            );
          }
          await client.query('commit');
        } catch (err) {
          await client.query('rollback').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
        reply.code(201);
        return { left: request.body.copies.length };
      }
      if (!(await isVerifiedMember(app.db, km, initiativeId, to.id))) {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      const dekRef = await contentDekRef(app.db, initiativeId);
      if (!dekRef) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const meta = await readOwnMeta(client, km, to.id, dekRef);
        if (!isVerifiedMeta(meta)) return 'not_verified' as const;
        const material = currentMaterial(meta, to.public_key) ?? { publicKey: to.public_key!, copies: [], handOvers: [] };
        const byEpoch = new Map(material.handOvers.map((h) => [h.epoch, h]));
        for (const copy of request.body.copies) byEpoch.set(copy.epoch, copy);
        await writeOwnMeta(client, km, to.id, dekRef, { ...meta, verifiedKey: { ...material, handOvers: [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch) } });
        return 'left' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'not_verified') {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      reply.code(201);
      return { left: request.body.copies.length };
    },
  );

  // The caller's own copies, only for epochs left for them or already held. A verified member's request is
  // cleared once the newest epoch is kept.
  app.put<{ Params: { id: string }; Body: { copies: Copy[] } }>(
    '/initiatives/:id/verified-keys/mine',
    {
      schema: { body: { type: 'object', required: ['copies'], additionalProperties: false, properties: { copies: copiesSchema(OWN_COPY_PATTERN) } } },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const who = await standing(request, initiativeId, reply);
      if (!who) return { error: 'not_a_reader' };
      const publicKey = await publicKeyOf(who.me);
      if (!publicKey) {
        reply.code(409);
        return { error: 'no_public_key' };
      }
      if (who.lead) {
        if ((await storeLeadVerifiedCopies(app.db, initiativeId, who.me, publicKey, request.body.copies)) === 'no_copy') {
          reply.code(409);
          return { error: 'no_copy' };
        }
        return { stored: request.body.copies.length };
      }
      const dekRef = await contentDekRef(app.db, initiativeId);
      if (!dekRef) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const newest = (await verifiedEpochs(app.db, initiativeId)).at(-1);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const meta = await readOwnMeta(client, km, who.me, dekRef);
        if (!isVerifiedMeta(meta)) return 'no_copy' as const;
        const material = currentMaterial(meta, publicKey);
        const allowed = new Set([...(material?.handOvers ?? []), ...(material?.copies ?? [])].map((c) => c.epoch));
        if (!material || request.body.copies.some((c) => !allowed.has(c.epoch))) return 'no_copy' as const;
        const copies = new Map(material.copies.map((c) => [c.epoch, c]));
        for (const copy of request.body.copies) copies.set(copy.epoch, copy);
        const kept = new Set(request.body.copies.map((c) => c.epoch));
        const next = {
          ...material,
          copies: [...copies.values()].sort((a, b) => a.epoch - b.epoch),
          handOvers: material.handOvers.filter((h) => !kept.has(h.epoch)),
        };
        if (newest !== undefined && copies.has(newest)) delete next.request;
        await writeOwnMeta(client, km, who.me, dekRef, { ...meta, verifiedKey: next });
        return 'stored' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'no_copy') {
        reply.code(409);
        return { error: 'no_copy' };
      }
      return { stored: request.body.copies.length };
    },
  );

  // A verified member asks for newer keys with a proof under an epoch they hold, kept in their record with
  // its time.
  app.post<{ Params: { id: string }; Body: { proofEpoch: number; proof: string } }>(
    '/initiatives/:id/verified-keys/request',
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
      const initiativeId = request.params.id;
      const who = await standing(request, initiativeId, reply);
      if (!who) return { error: 'not_a_reader' };
      if (who.lead) {
        reply.code(409);
        return { error: 'leads_do_not_ask' };
      }
      const publicKey = await publicKeyOf(who.me);
      const dekRef = await contentDekRef(app.db, initiativeId);
      if (!publicKey || !dekRef) {
        reply.code(409);
        return { error: 'no_public_key' };
      }
      const live = await liveVerifiedEpochs(app.db, initiativeId);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const meta = await readOwnMeta(client, km, who.me, dekRef);
        if (!isVerifiedMeta(meta)) return 'not_held' as const;
        const material = currentMaterial(meta, publicKey);
        const held = (material?.copies ?? []).map((c) => c.epoch);
        if (!material || !held.includes(request.body.proofEpoch)) return 'not_held' as const;
        if (live.every((e) => held.includes(e))) return 'nothing_missing' as const;
        await writeOwnMeta(client, km, who.me, dekRef, {
          ...meta,
          verifiedKey: { ...material, request: { proofEpoch: request.body.proofEpoch, proof: request.body.proof, at: new Date().toISOString() } },
        });
        return 'asked' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome !== 'asked') {
        reply.code(409);
        return { error: outcome === 'not_held' ? 'verified_key_not_held' : 'nothing_missing' };
      }
      reply.code(201);
      return { status: 'waiting' };
    },
  );

  // The waiting requests of both kinds, only to an app on the team holding the newest live epoch.
  app.get<{ Params: { id: string } }>('/initiatives/:id/verified-keys/requests', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    const who = await standing(request, initiativeId, reply);
    if (!who || !who.lead) {
      reply.code(403);
      return { error: 'not_a_lead' };
    }
    if (!(await holdsNewestLiveVerifiedEpoch(app.db, initiativeId, who.me))) return { requests: [], leadRequests: [] };
    const dekRef = await contentDekRef(app.db, initiativeId);
    if (!dekRef) return { requests: [], leadRequests: [] };
    const asOf = rosterVisibleAsOf(config.rosterVisibilityWindowMs);
    const live = await liveVerifiedEpochs(app.db, initiativeId);
    const newest = live.at(-1)!;
    return {
      requests: await nameSecondHalves(app.db, initiativeId, await waitingVerifiedRequests(app.db, km, initiativeId, dekRef, asOf, live), (r) => r.publicKey),
      leadRequests: await nameSecondHalves(app.db, initiativeId, await waitingLeadRequests(app.db, initiativeId, newest, asOf), (r) => r.publicKey),
    };
  });
}
