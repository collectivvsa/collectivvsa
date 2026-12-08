// The team key's routes. Every member gets the public halves, the signatures, the signers and the
// confirmations, and the organizing team also gets the sealed private halves and each person's own locked
// signing key.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { isLeadRow, liveRoomEpochs } from '../roomKeys/repository.js';
import { confirmMemberKey, keyConfirmations, makeTeamEpoch, ownSigningKey, setSigningKey, teamEpochs, teamKeyDue, teamKeyUnopenable, teamSigners, type KeyConfirmation, type NewTeamEpoch } from './repository.js';
import { keyFingerprint } from '../posts/sealedText.js';
import { setTeamCanWrite } from './canWrite.js';

const writeStateSchema = {
  body: {
    type: 'object',
    required: ['canWrite'],
    additionalProperties: false,
    properties: { canWrite: { type: 'boolean' } },
  },
};

const B64 = '^[A-Za-z0-9_-]{40,200}$';
const epochSchema = {
  body: {
    type: 'object',
    required: ['epoch', 'publicKey', 'verifyKey', 'sealedPrivate', 'roomEpoch', 'groupEpoch', 'groupTag', 'makerSignature'],
    additionalProperties: false,
    properties: {
      epoch: { type: 'integer', minimum: 1 },
      publicKey: { type: 'string', pattern: B64 },
      verifyKey: { type: 'string', pattern: B64 },
      sealedPrivate: { type: 'string', pattern: '^r1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$', maxLength: 2000 },
      roomEpoch: { type: 'integer', minimum: 1 },
      groupEpoch: { type: 'integer', minimum: 1 },
      groupTag: { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' },
      signature: { type: 'string', pattern: B64 },
      makerSignature: { type: 'string', pattern: B64 },
    },
  },
};

const signingKeySchema = {
  body: {
    type: 'object',
    required: ['publicKey', 'privateLocked', 'replaces'],
    additionalProperties: false,
    properties: {
      publicKey: { type: 'string', pattern: B64 },
      replaces: { type: ['string', 'null'], pattern: B64 },
      privateLocked: { type: 'string', pattern: '^k1\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$', maxLength: 1000 },
    },
  },
};

const confirmationSchema = {
  body: {
    type: 'object',
    required: ['handle', 'fingerprint', 'epoch', 'signature'],
    additionalProperties: false,
    properties: {
      handle: { type: 'string', pattern: '^[2-9a-hjkmnp-z]{8}$' },
      fingerprint: { type: 'string', pattern: '^[A-Za-z0-9_-]{22}$' },
      epoch: { type: 'integer', minimum: 1 },
      signature: { type: 'string', pattern: B64 },
    },
  },
};

export async function registerTeamKeyRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'team-key-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  app.get<{ Params: { id: string } }>('/initiatives/:id/team-keys', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.params.id;
    const me = await memberParticipantId(app.db, request.auth, initiativeId);
    if (!me) {
      reply.code(403);
      return { error: 'members_only' };
    }
    const lead = await isLeadRow(app.db, initiativeId, me);
    const all = await teamEpochs(app.db, initiativeId);
    const newest = all.at(-1);
    return {
      epochs: all.map((e) => ({
        epoch: e.epoch, publicKey: e.publicKey, verifyKey: e.verifyKey, roomEpoch: e.roomEpoch, groupEpoch: e.groupEpoch,
        groupTag: e.groupTag, signature: e.signature, makerSignature: e.makerSignature, ...(lead ? { sealedPrivate: e.sealedPrivate } : {}),
      })),
      signers: await teamSigners(app.db, initiativeId),
      ...(lead ? { mySigningKey: await ownSigningKey(app.db, me) } : {}),
      confirmations: await keyConfirmations(app.db, initiativeId, app.keyManager),
      lead,
      ...(await (async () => {
        const live = await liveRoomEpochs(app.db, initiativeId);
        return { renewDue: lead && teamKeyDue(newest, live), canRestart: lead && teamKeyUnopenable(newest, live) };
      })()),
    };
  });

  // The next team key epoch, from an app on the organizing team, signed by its maker.
  app.post<{ Params: { id: string }; Body: NewTeamEpoch }>(
    '/initiatives/:id/team-keys',
    { schema: epochSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      const outcome = me ? await makeTeamEpoch(app.db, initiativeId, me, request.body) : 'not_a_lead';
      if (outcome === 'not_a_lead' || outcome === 'room_key_not_held') {
        reply.code(403);
        return { error: outcome };
      }
      if (outcome !== 'made') {
        reply.code(409);
        return { error: outcome === 'not_next' ? 'epoch_not_next' : outcome === 'not_due' ? 'renewal_not_due' : outcome };
      }
      reply.code(201);
      return { epoch: request.body.epoch };
    },
  );

  // A team member's app keeps its signing key. One kept meanwhile by another of their apps is not
  // overwritten.
  app.put<{ Params: { id: string }; Body: { publicKey: string; privateLocked: string; replaces: string | null } }>(
    '/initiatives/:id/team-signing-key',
    { schema: signingKeySchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      const outcome = me ? await setSigningKey(app.db, initiativeId, me, request.body) : 'not_a_lead';
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome === 'changed') {
        reply.code(409);
        return { error: 'signing_key_changed' };
      }
      return { stored: true };
    },
  );

  // Someone on the team keeps a signed confirmation of a member's new key, for the key now on their
  // record.
  app.post<{ Params: { id: string }; Body: KeyConfirmation }>(
    '/initiatives/:id/key-confirmations',
    { schema: confirmationSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      const outcome = me ? await confirmMemberKey(app.db, initiativeId, me, request.body, app.keyManager, keyFingerprint) : 'not_a_lead';
      if (outcome === 'not_a_lead') {
        reply.code(403);
        return { error: 'not_a_lead' };
      }
      if (outcome === 'no_member') {
        reply.code(404);
        return { error: 'no_member' };
      }
      if (outcome !== 'confirmed') {
        reply.code(409);
        return { error: outcome };
      }
      return { confirmed: true };
    },
  );

  // A member's app reports whether it can write to the organizing team yet. The organizers' own are
  // refused.
  app.put<{ Params: { id: string }; Body: { canWrite: boolean } }>(
    '/initiatives/:id/team-write-state',
    { schema: writeStateSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      const outcome = me ? await setTeamCanWrite(app.db, initiativeId, me, request.body.canWrite, app.keyManager) : 'no_member';
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome !== 'stored') {
        reply.code(403);
        return { error: outcome === 'organizing_team' ? 'organizing_team' : 'members_only' };
      }
      return { stored: true };
    },
  );
}
