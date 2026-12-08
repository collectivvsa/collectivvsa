// Vouching in person: a lead shows a 30-second code, a coworker's phone trades it for blind signatures
// with no session, and later attaches the token to its own seat. The lead learns only that their code was
// used.
import { generateQrPngBase64 } from '../lib/qr.js';
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { leadWriteRefusal } from '../auth/lead.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { consumeToken, peekTokens } from '../lib/rateLimiter.js';
import { PUBLIC_SUMMARY_LIMITS, VOUCH_CODES_PER_LEAD_LIMITS, VOUCH_SIGN_IP_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { findInitiativeById, type Initiative } from '../initiatives/repository.js';
import { ACCEPTED_MODULUS_BYTES, BlindSignInputError, PREPARED_MESSAGE_BYTES, blindSign, tokenHash, verifyToken } from './blind.js';
import { currentEpoch, isAcceptedEpoch, oldestKeptWeek } from './epoch.js';
import { getOrCreateEpochKey, publishedKeys, readPublicKey } from './keys.js';
import { issueVouchCode, spendVouchCode, spentOrExpired, vouchCodeStatus } from './codes.js';
import { membershipVerifyOpen } from './membership.js';
import { confirmAnswersForMember } from '../participants/answerLink.js';

const LEAD_KEY = (initiativeId: string, leadId: string) => `ratelimit:vouch-lead:${initiativeId}:${leadId}`;

function vouchingOpen(initiative: Initiative): boolean {
  return initiative.verificationMethod === 'in_person';
}

function writable(initiative: Initiative): boolean {
  return !(initiative.frozen || initiative.legalHold || initiative.closeRequestedAt !== null || initiative.status === 'closing');
}

function decodeFixed(value: unknown, bytes: number | readonly number[]): Buffer | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const buf = Buffer.from(value, 'base64url');
  return (typeof bytes === 'number' ? buf.length === bytes : bytes.includes(buf.length)) ? buf : null;
}

const b64 = { type: 'string', minLength: 1, maxLength: 1024, pattern: '^[A-Za-z0-9_-]+$' } as const;

const signSchema = {
  body: {
    type: 'object',
    required: ['initiativeId', 'code', 'epoch', 'blindedVouch', 'blindedPass'],
    additionalProperties: false,
    properties: {
      initiativeId: { type: 'string', minLength: 1, maxLength: 64 },
      code: { type: 'string', minLength: 16, maxLength: 64, pattern: '^[A-Za-z0-9_-]+$' },
      epoch: { type: 'integer' },
      blindedVouch: b64,
      blindedPass: b64,
    },
  },
} as const;

interface SignBody {
  initiativeId: string;
  code: string;
  epoch: number;
  blindedVouch: string;
  blindedPass: string;
}

const redeemSchema = {
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  body: {
    type: 'object',
    required: ['epoch', 'message', 'signature'],
    additionalProperties: false,
    properties: { epoch: { type: 'integer' }, message: b64, signature: b64 },
  },
} as const;

interface RedeemBody {
  epoch: number;
  message: string;
  signature: string;
}

export async function registerVouchSigningRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const signRateLimit = rateLimit(app.redis, [{ keyPrefix: 'vouch-sign:ip', limits: VOUCH_SIGN_IP_LIMITS, identify: byIp }]);
  const keysRateLimit = rateLimit(app.redis, [{ keyPrefix: 'vouch-keys:ip', limits: PUBLIC_SUMMARY_LIMITS, identify: byIp }]);
  const memberRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'vouch-member', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Only an organizer or co-organizer who may write mints a code, one live code at a time, within a daily
  // limit. The code and week ride in the link's fragment, after the #.
  app.post<{ Params: { id: string } }>('/initiatives/:id/vouch/code', { preHandler: [requireAuth(config), memberRateLimit] }, async (request, reply) => {
    const { id: initiativeId } = request.params;
    const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
    if (refusal) {
      reply.code(403);
      return { error: refusal };
    }
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative || !vouchingOpen(initiative)) {
      reply.code(403);
      return { error: 'vouching_unavailable' };
    }
    if (!writable(initiative)) {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    const leadId = await memberParticipantId(app.db, request.auth, initiativeId);
    if (!leadId) {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    const remaining = await peekTokens(app.redis, LEAD_KEY(initiativeId, leadId), VOUCH_CODES_PER_LEAD_LIMITS);
    if (remaining < 1) {
      reply.code(429);
      return { error: 'vouch_limit', limit: VOUCH_CODES_PER_LEAD_LIMITS.capacity };
    }
    const epoch = currentEpoch();
    await getOrCreateEpochKey(app.db, initiative, epoch, 'vouch', app.keyManager);
    await getOrCreateEpochKey(app.db, initiative, epoch, 'join_pass', app.keyManager);
    const { code, expiresAt } = await issueVouchCode(app.redis, { initiativeId, epoch, leadId });
    const link = `${config.frontendOrigin}/v#${initiativeId}.${code}.${epoch}`;
    reply.code(201);
    return {
      code,
      epoch,
      expiresAt: new Date(expiresAt).toISOString(),
      remaining,
      limit: VOUCH_CODES_PER_LEAD_LIMITS.capacity,
      link,
      qrCodePngBase64: await generateQrPngBase64(link),
    };
  });

  // Only the lead who made a code can ask whether it was used.
  app.get<{ Params: { id: string; code: string } }>('/initiatives/:id/vouch/code/:code', { preHandler: [requireAuth(config)] }, async (request, reply) => {
    const { id: initiativeId, code } = request.params;
    const leadId = await memberParticipantId(app.db, request.auth, initiativeId);
    if (!leadId || (await leadWriteRefusal(app.db, request.auth, initiativeId)) === 'organizer_only') {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    const status = await vouchCodeStatus(app.redis, initiativeId, leadId, code);
    const remaining = await peekTokens(app.redis, LEAD_KEY(initiativeId, leadId), VOUCH_CODES_PER_LEAD_LIMITS);
    return { status, remaining, limit: VOUCH_CODES_PER_LEAD_LIMITS.capacity };
  });

  // The public keys, the same list for every caller.
  app.get<{ Params: { id: string } }>('/initiatives/:id/vouch/keys', { preHandler: keysRateLimit }, async (request, reply) => {
    const initiative = await findInitiativeById(app.db, request.params.id, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }
    if (membershipVerifyOpen(initiative) && writable(initiative)) await getOrCreateEpochKey(app.db, initiative, currentEpoch(), 'vouch', app.keyManager);
    return { epochs: await publishedKeys(app.db, initiative.id) };
  });

  // Takes no session and reads nothing about the caller but a keyed hash of the address for rate limiting.
  // The code is spent once, both blinded values are signed under that week's keys, and the lead's weekly
  // count goes up.
  app.post<{ Body: SignBody }>('/vouch/sign', { schema: signSchema, preHandler: signRateLimit }, async (request, reply) => {
    const { initiativeId, code, epoch, blindedVouch, blindedPass } = request.body;
    const vouchMsg = decodeFixed(blindedVouch, ACCEPTED_MODULUS_BYTES);
    const passMsg = decodeFixed(blindedPass, ACCEPTED_MODULUS_BYTES);
    if (!vouchMsg || !passMsg) {
      reply.code(400);
      return { error: 'invalid_blinded_message' };
    }
    const record = await spendVouchCode(app.redis, code);
    if (!record) {
      const why = await spentOrExpired(app.redis, code);
      reply.code(410);
      return { error: why === 'used' ? 'code_used' : 'code_expired' };
    }
    if (record.initiativeId !== initiativeId || record.epoch !== epoch) {
      reply.code(400);
      return { error: 'code_mismatch' };
    }
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative || !vouchingOpen(initiative)) {
      reply.code(403);
      return { error: 'vouching_unavailable' };
    }
    if (!writable(initiative)) {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if (!(await consumeToken(app.redis, LEAD_KEY(initiativeId, record.leadId), VOUCH_CODES_PER_LEAD_LIMITS))) {
      reply.code(429);
      return { error: 'vouch_limit' };
    }
    const vouchKey = await getOrCreateEpochKey(app.db, initiative, epoch, 'vouch', app.keyManager);
    const passKey = await getOrCreateEpochKey(app.db, initiative, epoch, 'join_pass', app.keyManager);
    let vouchSignature: Buffer;
    let passSignature: Buffer;
    try {
      vouchSignature = blindSign(vouchKey.privateKeyDer, vouchKey.publicKeyDer, vouchMsg);
      passSignature = blindSign(passKey.privateKeyDer, passKey.publicKeyDer, passMsg);
    } catch (err) {
      if (err instanceof BlindSignInputError) {
        reply.code(400);
        return { error: 'invalid_blinded_message' };
      }
      throw err;
    }
    await app.db.query(
      `insert into vouch_lead_weekly (initiative_id, participant_id, week, count) values ($1, $2, $3, 1)
       on conflict (participant_id, week) do update set count = vouch_lead_weekly.count + 1`,
      [initiativeId, record.leadId, currentEpoch()],
    );
    return {
      epoch,
      vouchSignature: vouchSignature.toString('base64url'),
      passSignature: passSignature.toString('base64url'),
    };
  });

  // Attaches a finished token to the caller's own seat: verified against the week's vouch key, recorded by
  // hash so it works once, and the seat confirmed, in one transaction. Refused while frozen, held or
  // closing.
  app.post<{ Params: { id: string }; Body: RedeemBody }>(
    '/initiatives/:id/vouch/redeem',
    { schema: redeemSchema, preHandler: [requireAuth(config), memberRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const seatId = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!seatId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const { epoch, message, signature } = request.body;
      const prepared = decodeFixed(message, PREPARED_MESSAGE_BYTES);
      const sig = decodeFixed(signature, ACCEPTED_MODULUS_BYTES);
      if (!prepared || !sig || !isAcceptedEpoch(epoch)) {
        reply.code(400);
        return { error: 'invalid_token' };
      }
      const publicKey = await readPublicKey(app.db, initiativeId, epoch, 'vouch');
      if (!publicKey || !verifyToken(publicKey, prepared, sig)) {
        reply.code(400);
        return { error: 'invalid_token' };
      }
      const client = await app.db.connect();
      try {
        await client.query('begin');
        const { rows: guard } = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string }>(
          'select frozen, legal_hold, close_requested_at, status from initiatives where id = $1 for share',
          [initiativeId],
        );
        const g = guard[0];
        if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        const { rows: seat } = await client.query<{ confirmed: boolean }>(
          'select confirmed from participants where id = $1 and initiative_id = $2 for update',
          [seatId, initiativeId],
        );
        if (!seat[0]) {
          await client.query('rollback');
          reply.code(403);
          return { error: 'not_a_member' };
        }
        if (seat[0].confirmed) {
          await client.query('rollback');
          return { status: 'already_confirmed' };
        }
        const spent = await client.query(
          'insert into vouch_spent (initiative_id, epoch, token_hash) values ($1, $2, $3) on conflict do nothing',
          [initiativeId, epoch, tokenHash(prepared)],
        );
        if ((spent.rowCount ?? 0) === 0) {
          await client.query('rollback');
          reply.code(409);
          return { error: 'token_used' };
        }
        await client.query('update participants set confirmed = true where id = $1', [seatId]);
        await confirmAnswersForMember(client, app.keyManager, seatId);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }
      return { status: 'confirmed' };
    },
  );

  // For the organizing team: each lead's vouch count this week, by handle, never who was vouched.
  app.get<{ Params: { id: string } }>('/initiatives/:id/vouch/weekly', { preHandler: [requireAuth(config)] }, async (request, reply) => {
    const { id: initiativeId } = request.params;
    if ((await leadWriteRefusal(app.db, request.auth, initiativeId)) === 'organizer_only') {
      reply.code(403);
      return { error: 'organizer_only' };
    }
    const week = currentEpoch();
    const { rows } = await app.db.query<{ handle: string; count: number }>(
      `select p.handle, w.count from vouch_lead_weekly w join participants p on p.id = w.participant_id
        where w.initiative_id = $1 and w.week = $2 and w.week >= $3 order by p.handle`,
      [initiativeId, week, oldestKeptWeek()],
    );
    return { week, leads: rows.map((r) => ({ handle: r.handle, count: r.count })) };
  });
}
