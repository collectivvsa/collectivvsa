// Routes for a former organizer rejoining as a member with their retired key. None issues a session. The
// key is sent again on each call that needs it, never traded for a ticket.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from './authenticate.js';
import { isLead } from './lead.js';
import { memberParticipantId } from './memberSeat.js';
import { displayNameForParticipant, sealedNameForParticipant } from './organizerKeyReissue.js';
import {
  applyWorkProof,
  createReturnRequest,
  findAwaitingWorkProof,
  listPendingReturns,
  readReturnStatus,
  redeemReturnLink,
  stopReturn,
  verifyRetiredOrganizerKey,
  findRetiredOrganizerKeys,
  type ReturnMethod,
} from './organizerReturn.js';
import { hashSignIn, LOCKED_KEY_PATTERN, passwordSaltFor, SALT_PATTERN, SIGN_IN_PATTERN } from './e2eeCredential.js';
import { USERNAME_HASH_PATTERN, type NameKey } from '../participants/username.js';
import { SELF_SEALED_USERNAME } from '../posts/sealedText.js';
import { confirmEmailChallenge, createEmailChallenge, generateVerificationCode } from './emailChallenge.js';
import { normalizeEmail } from './normalizeEmail.js';
import { findInitiativeById } from '../initiatives/repository.js';
import { computeIdentityDigest } from '../secrets/identityDigest.js';
import { enqueueOrganizerReturn } from '../notifications/queue.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { hashRateLimitEmail } from '../lib/hashClientIp.js';
import {
  EMAIL_CONFIRM_LIMITS,
  EMAIL_START_LIMITS,
  EMAIL_START_RECIPIENT_LIMITS,
  LOGIN_LIMITS,
  WRITE_LIMITS,
} from '../lib/rateLimits.js';
import { ownSecondHalfOfCredential, sealedSecondSchema } from '../secondKeys/repository.js';

const keySchema = {
  initiativeId: { type: 'string', minLength: 1, maxLength: 32 },
  signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
} as const;

const statusSchema = {
  body: {
    type: 'object',
    required: ['initiativeId'],
    additionalProperties: false,
    properties: keySchema,
  },
} as const;

const createSchema = {
  body: {
    type: 'object',
    required: ['initiativeId', 'method'],
    additionalProperties: false,
    properties: {
      ...keySchema,
      pending: {
        type: 'object',
        required: ['signIn', 'salt'],
        additionalProperties: false,
        properties: {
          signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
          salt: { type: 'string', pattern: SALT_PATTERN },
          privateKeyByPassword: { type: 'string', pattern: LOCKED_KEY_PATTERN },
          secondByPassword: sealedSecondSchema,
        },
      },
      method: { type: 'string', enum: ['work', 'contact', 'key'] },
      username: { type: 'string', maxLength: 64 },
      usernameHash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
      usernameSelf: { type: 'string', pattern: SELF_SEALED_USERNAME },
    },
  },
} as const;

const emailStartSchema = {
  body: {
    type: 'object',
    required: ['returnRef', 'email'],
    additionalProperties: false,
    properties: {
      returnRef: { type: 'string', minLength: 1, maxLength: 64 },
      email: { type: 'string', format: 'email', maxLength: 320 },
    },
  },
} as const;

const emailConfirmSchema = {
  body: {
    type: 'object',
    required: ['challengeId', 'code'],
    additionalProperties: false,
    properties: {
      challengeId: { type: 'string', minLength: 1, maxLength: 64 },
      code: { type: 'string', pattern: '^[0-9]{6}$' },
    },
  },
} as const;

const linkSchema = {
  body: {
    type: 'object',
    required: ['token'],
    additionalProperties: false,
    properties: { token: { type: 'string', minLength: 8, maxLength: 128 } },
  },
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerOrganizerReturnRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const keyedRateLimit = rateLimit(app.redis, [{ keyPrefix: 'organizer-return:ip', limits: LOGIN_LIMITS, identify: byIp }]);
  const emailStartRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'organizer-return-email:ip', limits: EMAIL_START_LIMITS, identify: byIp },
  ]);
  const emailConfirmRateLimit = rateLimit(app.redis, [
    {
      keyPrefix: 'organizer-return-confirm:challenge',
      limits: EMAIL_CONFIRM_LIMITS,
      identify: (request: FastifyRequest) => (request.body as { challengeId?: string })?.challengeId ?? null,
    },
  ]);
  const leadWriteRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'organizer-return-stop', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  const retiredProof = (body: { signIn?: string }): { error: string; status: number } | { secret: string } =>
    body.signIn === undefined ? ({ error: 'invalid_request', status: 400 } as const) : { secret: body.signIn };

  // Answers only to the exact retired key. The locked private key is returned only to a former organizer
  // with no member login.
  app.post<{ Body: { initiativeId: string; signIn?: string } }>(
    '/auth/organizer/return/status',
    { schema: statusSchema, preHandler: keyedRateLimit },
    async (request, reply) => {
      const initiativeId = request.body.initiativeId.trim().toLowerCase();
      const proof = retiredProof(request.body);
      if ('error' in proof) {
        reply.code(proof.status);
        return { error: proof.error };
      }
      const match = await verifyRetiredOrganizerKey(app.db, initiativeId, proof.secret);
      if (!match) {
        reply.code(401);
        return { error: 'invalid_credentials' };
      }
      const status = await readReturnStatus(app.db, match, app.keyManager);
      const keys = !match.hasMemberLogin ? await findRetiredOrganizerKeys(app.db, match.credentialId) : null;
      const second = keys ? await ownSecondHalfOfCredential(app.db, match.credentialId, 'key') : null;
      return { ...status, ...(keys ? { keys: { ...keys, ...(second ? { second } : {}) } } : {}) };
    },
  );

  // Opens a request with the chosen member password as the browser derived it. A personal-email request is
  // sent its link, and a key-only request a notice that the key was used.
  app.post<{
    Body: {
      initiativeId: string;
      signIn?: string;
      method: ReturnMethod;
      username?: string;
      usernameHash?: string;
      usernameSelf?: string;
      pending?: { signIn: string; salt: string; privateKeyByPassword?: string; secondByPassword?: string };
    };
  }>(
    '/auth/organizer/return',
    { schema: createSchema, preHandler: keyedRateLimit },
    async (request, reply) => {
      const initiativeId = request.body.initiativeId.trim().toLowerCase();
      const proof = retiredProof(request.body);
      if ('error' in proof) {
        reply.code(proof.status);
        return { error: proof.error };
      }
      const { pending } = request.body;
      if (pending === undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const match = await verifyRetiredOrganizerKey(app.db, initiativeId, proof.secret);
      if (!match) {
        reply.code(401);
        return { error: 'invalid_credentials' };
      }
      if (match.hasMemberLogin) {
        reply.code(409);
        return { error: 'member_login_exists' };
      }
      if (
        (request.body.username?.trim() || null) !== null ||
        (request.body.usernameHash !== undefined) !== (request.body.usernameSelf !== undefined)
      ) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const username: NameKey | null = request.body.usernameHash !== undefined ? { usernameHash: request.body.usernameHash } : null;
      const passwordHash = await hashSignIn(pending.signIn);
      const outcome = await createReturnRequest(app.db, app.keyManager, {
        match,
        method: request.body.method,
        username,
        usernameSelf: request.body.usernameSelf ?? null,
        passwordHash,
        pendingKey: { salt: pending.salt, privateKeyByPassword: pending.privateKeyByPassword ?? null, secondByPassword: pending.secondByPassword },
        expectedSalt: (hash) => passwordSaltFor(config, initiativeId, hash),
      });
      if (!outcome.ok) {
        reply.code(outcome.reason === 'initiative_frozen' ? 403 : 409);
        return { error: outcome.reason };
      }
      if (outcome.request.method !== 'work') {
        await enqueueOrganizerReturn(app.notificationQueue, outcome.request.id).catch((err: unknown) =>
          request.log.warn({ err }, 'organizer return message could not be queued'),
        );
      }
      reply.code(201);
      return {
        returnRef: outcome.request.id,
        method: outcome.request.method,
        status: outcome.request.status,
        eligibleAt: outcome.request.eligibleAt ? outcome.request.eligibleAt.toISOString() : null,
        username: outcome.username,
      };
    },
  );

  // Work proof by email code. The address is fingerprinted at once and compared with the former
  // organizer's only after the code is confirmed.
  app.post<{ Body: { returnRef: string; email: string } }>(
    '/auth/organizer/return/email/start',
    { schema: emailStartSchema, preHandler: emailStartRateLimit },
    async (request, reply) => {
      const { returnRef, email } = request.body;
      const pending = UUID.test(returnRef) ? await findAwaitingWorkProof(app.db, returnRef) : null;
      if (!pending) {
        reply.code(400);
        return { error: 'invalid_or_expired_return' };
      }
      const initiative = await findInitiativeById(app.db, pending.initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if (initiative.verificationMethod !== 'email_code') {
        reply.code(400);
        return { error: 'wrong_verification_method' };
      }
      const normalizedEmail = normalizeEmail(email);
      if (normalizedEmail.split('@')[1] !== initiative.domain) {
        reply.code(400);
        return { error: 'domain_mismatch' };
      }
      if (
        !(await consumeToken(
          app.redis,
          `ratelimit:email-start:to:${hashRateLimitEmail(normalizedEmail)}`,
          EMAIL_START_RECIPIENT_LIMITS,
        ))
      ) {
        reply.code(429);
        return { error: 'too_many_requests' };
      }
      const identityKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiative.id);
      const code = generateVerificationCode();
      const challengeId = await createEmailChallenge(app.redis, {
        code,
        context: {
          purpose: 'organizer_return',
          returnId: pending.id,
          initiativeId: initiative.id,
          digest: computeIdentityDigest(identityKey, normalizedEmail),
        },
      });
      void app.emailSender
        .sendVerificationCode({ to: normalizedEmail, code })
        .catch((err) => app.log.warn({ err }, 'organizer return verification code send failed'));
      reply.code(201);
      return { challengeId };
    },
  );

  app.post<{ Body: { challengeId: string; code: string } }>(
    '/auth/organizer/return/email/confirm',
    { schema: emailConfirmSchema, preHandler: emailConfirmRateLimit },
    async (request, reply) => {
      const result = await confirmEmailChallenge(app.redis, request.body.challengeId, request.body.code);
      if (result.outcome === 'not_found') {
        reply.code(400);
        return { error: 'invalid_or_expired_challenge' };
      }
      if (result.outcome === 'too_many_attempts') {
        reply.code(400);
        return { error: 'too_many_attempts' };
      }
      if (result.outcome === 'incorrect_code') {
        reply.code(400);
        return { error: 'incorrect_code' };
      }
      if (result.context.purpose !== 'organizer_return') {
        reply.code(400);
        return { error: 'invalid_or_expired_challenge' };
      }
      const proved = await applyWorkProof(app.db, app.keyManager, result.context.returnId, result.context.digest);
      if (proved.outcome === 'gone') {
        reply.code(400);
        return { error: 'invalid_or_expired_return' };
      }
      if (proved.outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (proved.outcome === 'mismatch') {
        reply.code(409);
        return { error: 'identity_mismatch', attemptsLeft: proved.attemptsLeft };
      }
      await enqueueOrganizerReturn(app.notificationQueue, result.context.returnId).catch((err: unknown) =>
        request.log.warn({ err }, 'organizer return notice could not be queued'),
      );
      return {
        status: 'pending',
        initiativeId: proved.initiativeId,
        eligibleAt: proved.eligibleAt.toISOString(),
        username: proved.username,
      };
    },
  );

  // The personal-email proof link, redeemed once.
  app.post<{ Body: { token: string } }>(
    '/auth/organizer/return/link',
    { schema: linkSchema, preHandler: keyedRateLimit },
    async (request, reply) => {
      const proved = await redeemReturnLink(app.db, app.keyManager, request.body.token);
      if (proved.outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (proved.outcome !== 'pending') {
        reply.code(400);
        return { error: 'invalid_token' };
      }
      return {
        status: 'pending',
        initiativeId: proved.initiativeId,
        eligibleAt: proved.eligibleAt.toISOString(),
        username: proved.username,
      };
    },
  );

  // The organizers see each return whose wait is running, by display name.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-returns',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'leads_only' };
      }
      const pending = await listPendingReturns(app.db, initiativeId);
      const requests = [];
      for (const r of pending) {
        requests.push({
          id: r.id,
          name: await displayNameForParticipant(app.db, r.participantId, app.keyManager),
          sealedName: await sealedNameForParticipant(app.db, r.participantId, app.keyManager),
          method: r.method,
          eligibleAt: r.eligibleAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
        });
      }
      return { requests };
    },
  );

  // The organizer or any co-organizer can stop a return.
  app.post<{ Params: { id: string; returnId: string } }>(
    '/initiatives/:id/organizer-returns/:returnId/stop',
    { preHandler: [requireAuth(config), leadWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId, returnId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'leads_only' };
      }
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!UUID.test(returnId) || !(await stopReturn(app.db, initiativeId, returnId, me))) {
        reply.code(409);
        return { error: 'nothing_pending' };
      }
      return { stopped: true };
    },
  );
}
