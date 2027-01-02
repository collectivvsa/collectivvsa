// A signed-in member makes their second half: an ML-KEM key beside their own, sealed in their browser under every
// secret they sign in with, and a new recovery code for each. All of it is saved together, or none.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { hashSignIn, memberKeysSchema, SIGN_IN_PATTERN, type RecoveryKeys } from '../auth/e2eeCredential.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { organizerRecoverySelectorTaken, setOrganizerRecoveryCodeWithKey, verifyOrganizerKey } from '../auth/organizerCredentials.js';
import { verifyPasswordOrDummy } from '../auth/passwordVerify.js';
import { sessionStillCurrent, takeSubjectLock, withSubjectRevocationLock } from '../auth/session.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { findParticipantCredentialById, recoverySelectorTaken, setRecoveryCodeWithKey } from '../participants/repository.js';
import { hasSecondHalf, keepSecondHalf, KeyFormRefused, participantOfCredential, sealedSecondSchema, secondHalfSchema, type SecondHalfGiven } from './repository.js';

class ProofSuperseded extends Error {}

interface Way {
  signIn: string;
  sealed: string;
  recovery: RecoveryKeys;
}
const waySchema = {
  type: 'object',
  required: ['signIn', 'sealed', 'recovery'],
  additionalProperties: false,
  properties: {
    signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
    sealed: sealedSecondSchema,
    recovery: { ...memberKeysSchema.properties.recovery, required: [...memberKeysSchema.properties.recovery.required, 'secondByRecovery'] },
  },
} as const;

const WAITS = `select 1 from organizer_handover_offers o where o.from_participant_id = $1 and o.status = 'offered' and o.expires_at > now()
               union all select 1 from organizer_returns r where r.participant_id = $1 and r.status in ('awaiting_proof', 'pending') limit 1`;

export async function registerSecondKeyRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'second-half-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // Tells a member's own app whether they have a second half, and by which of their own secrets it must open.
  app.get<{ Params: { id: string } }>('/initiatives/:id/second-half', { preHandler: requireAuth(config) }, async (request, reply) => {
    const me = await memberParticipantId(app.db, request.auth, request.params.id);
    if (!me) {
      reply.code(403);
      return { error: 'not_a_member' };
    }
    const [has, { rows }, waits] = await Promise.all([
      hasSecondHalf(app.db, me),
      app.db.query<{ password: boolean; key: boolean }>(
        `select p.private_key_by_password is not null as password,
                exists (select 1 from organizer_credentials c where c.participant_id = p.id and c.revoked_at is null and c.private_key_by_key is not null) as key
           from participants p where p.id = $1`,
        [me],
      ),
      app.db.query(WAITS, [me]),
    ]);
    return { has, ways: { password: rows[0]?.password ?? false, key: rows[0]?.key ?? false }, waits: (waits.rowCount ?? 0) > 0 };
  });

  // Makes it. Every secret named is proved first, and nothing is saved unless the half opens with all of them.
  app.post<{ Params: { id: string }; Body: { second: SecondHalfGiven; password?: Way; key?: Way } }>(
    '/initiatives/:id/second-half',
    {
      schema: {
        body: {
          type: 'object',
          required: ['second'],
          additionalProperties: false,
          properties: { second: secondHalfSchema, password: waySchema, key: waySchema },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const auth = request.auth;
      const me = await memberParticipantId(app.db, auth, initiativeId);
      if (!me || !auth) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const { second, password, key } = request.body;
      if (!(auth.role === 'organizer' ? key : password)) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const { rows: [member] } = await app.db.query<{ auth_generation: number }>('select auth_generation from participants where id = $1', [me]);
      if (password) {
        const held = await findParticipantCredentialById(app.db, me, app.keyManager);
        if (!(await verifyPasswordOrDummy(held?.passwordSalt ? held.passwordHash : null, password.signIn))) {
          reply.code(403);
          return { error: 'password_incorrect' };
        }
      }
      const proved = key ? await verifyOrganizerKey(app.db, initiativeId, key.signIn) : null;
      if (key && (!proved || (await participantOfCredential(app.db, proved.credentialId)) !== me)) {
        reply.code(403);
        return { error: 'organizer_key_incorrect' };
      }
      if ((password && (await recoverySelectorTaken(app.db, password.recovery.selector))) || (key && (await organizerRecoverySelectorTaken(app.db, key.recovery.selector)))) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const code = async (way: Way) => ({ selector: way.recovery.selector, verifierHash: await hashSignIn(way.recovery.signIn), privateKeyByRecovery: way.recovery.privateKeyByRecovery });
      const memberCode = password ? await code(password) : null;
      const organizerCode = key ? await code(key) : null;

      const outcome = await withSubjectRevocationLock(app.db, proved ? 'organizer' : 'participant', proved?.credentialId ?? me, async (client) => {
        if (proved) {
          await takeSubjectLock(client, 'participant', me);
          await client.query('select 1 from organizer_credentials where id = $1 for update', [proved.credentialId]);
        }
        if (!(await sessionStillCurrent(client, auth.role, auth.subjectId, auth.gen))) throw new ProofSuperseded();
        await client.query('select 1 from participants where id = $1 for update', [me]);
        if (await hasSecondHalf(client, me)) throw new KeyFormRefused('second_half_exists');
        if ((await client.query(WAITS, [me])).rowCount) return 'waits' as const;
        if (memberCode && !(await setRecoveryCodeWithKey(client, me, memberCode, member!.auth_generation))) throw new ProofSuperseded();
        if (organizerCode && !(await setOrganizerRecoveryCodeWithKey(client, proved!.credentialId, organizerCode, proved!.authGeneration))) throw new ProofSuperseded();
        await keepSecondHalf(client, { participantId: me, initiativeId }, second, {
          ...(password ? { password: password.sealed, recovery: password.recovery.secondByRecovery } : {}),
          ...(key ? { key: key.sealed, keyRecovery: key.recovery.secondByRecovery } : {}),
        });
        return 'made' as const;
      }).catch((err: unknown) => {
        if (err instanceof ProofSuperseded) return 'superseded' as const;
        throw err;
      });
      if (outcome === 'superseded') {
        reply.code(401);
        return { error: 'invalid_access_token' };
      }
      if (outcome === 'waits') {
        reply.code(409);
        return { error: 'second_half_waits' };
      }
      reply.code(201);
      return { ok: true };
    },
  );
}
