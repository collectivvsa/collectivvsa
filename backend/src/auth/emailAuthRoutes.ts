// Joining a group by work email and a six-digit code. The address is normalized and fingerprinted at once,
// and only the fingerprint is kept with the challenge. Whether the address has already joined is checked
// only after the right code comes back.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { findInitiativeById, isEmailBlocked, readInviteEnding } from '../initiatives/repository.js';
import { INVITE_CODE_CHANGED, INVITE_CODE_NOT_CURRENT, inviteEndingProperty, isCurrentCode } from '../initiatives/inviteEnding.js';
import { decodeBlinded, membershipAlreadyVerified, membershipVerifyOpen, verifyMembershipAndSign } from '../vouch/membership.js';
import { findParticipantByDigest } from '../participants/repository.js';
import { computeIdentityDigest } from '../secrets/identityDigest.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { hashRateLimitEmail } from '../lib/hashClientIp.js';
import {
  EMAIL_CONFIRM_LIMITS,
  EMAIL_START_LIMITS,
  EMAIL_START_RECIPIENT_LIMITS,
  MASS_INVITE_INITIATIVE_LIMITS,
} from '../lib/rateLimits.js';
import { normalizeEmail } from './normalizeEmail.js';
import { confirmEmailChallenge, createEmailChallenge, generateVerificationCode } from './emailChallenge.js';
import { issueSignupToken } from './signupToken.js';

const emailStartSchema = {
  body: {
    type: 'object',
    required: ['initiativeId', 'email'],
    additionalProperties: false,
    properties: {
      initiativeId: { type: 'string', minLength: 1, maxLength: 32 },
      email: { type: 'string', format: 'email', maxLength: 320 },
    },
  },
} as const;

interface EmailStartBody {
  initiativeId: string;
  email: string;
}

const emailJoinStartSchema = {
  body: { ...emailStartSchema.body, properties: { ...emailStartSchema.body.properties, inviteEnding: inviteEndingProperty } },
} as const;

interface EmailJoinStartBody extends EmailStartBody {
  inviteEnding?: string;
}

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

interface EmailConfirmBody {
  challengeId: string;
  code: string;
}

const membershipCodeSchema = {
  body: {
    type: 'object',
    required: ['challengeId', 'code', 'epoch', 'blindedMessage'],
    additionalProperties: false,
    properties: {
      challengeId: { type: 'string', minLength: 1, maxLength: 64 },
      code: { type: 'string', pattern: '^[0-9]{6}$' },
      epoch: { type: 'integer' },
      blindedMessage: { type: 'string', minLength: 1, maxLength: 1024, pattern: '^[A-Za-z0-9_-]+$' },
    },
  },
} as const;

interface MembershipCodeBody extends EmailConfirmBody {
  epoch: number;
  blindedMessage: string;
}

export async function registerEmailAuthRoutes(app: FastifyInstance): Promise<void> {
  const emailStartRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'email-start:ip', limits: EMAIL_START_LIMITS, identify: byIp },
    {
      keyPrefix: 'email-start:initiative',
      limits: MASS_INVITE_INITIATIVE_LIMITS,
      identify: (request: FastifyRequest) => (request.body as EmailStartBody).initiativeId,
    },
  ]);

  const emailConfirmRateLimit = rateLimit(app.redis, [
    {
      keyPrefix: 'email-confirm:challenge',
      limits: EMAIL_CONFIRM_LIMITS,
      identify: (request: FastifyRequest) => (request.body as EmailConfirmBody).challengeId,
    },
  ]);

  // Step one, for the group's current invite code and an address on its domain. Requests are limited per
  // address by a keyed hash of it. An address the organizer blocked gets the same answer and no code, and
  // the send is not awaited, so neither the answer nor its timing shows who is blocked.
  app.post<{ Body: EmailJoinStartBody }>(
    '/auth/email/start',
    { schema: emailJoinStartSchema, preHandler: emailStartRateLimit },
    async (request, reply) => {
      const { initiativeId, email, inviteEnding } = request.body;

      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if (!isCurrentCode(initiative, inviteEnding)) {
        reply.code(403);
        return { error: INVITE_CODE_NOT_CURRENT };
      }
      if (initiative.verificationMethod !== 'email_code') {
        reply.code(400);
        return { error: 'wrong_verification_method' };
      }

      const normalizedEmail = normalizeEmail(email);
      const emailDomain = normalizedEmail.split('@')[1];
      if (emailDomain !== initiative.domain) {
        reply.code(400);
        return { error: 'domain_mismatch' };
      }

      if (!(await consumeToken(app.redis, `ratelimit:email-start:to:${hashRateLimitEmail(normalizedEmail)}`, EMAIL_START_RECIPIENT_LIMITS))) {
        reply.code(429);
        return { error: 'too_many_requests' };
      }

      const initiativeKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiativeId);
      const digest = computeIdentityDigest(initiativeKey, normalizedEmail);

      const blocked = await isEmailBlocked(app.db, initiativeId, digest);

      const code = generateVerificationCode();
      const challengeId = await createEmailChallenge(app.redis, {
        code,
        context: { purpose: 'participant_join', initiativeId, digest, inviteEnding: initiative.inviteEnding },
      });

      if (!blocked) {
        void app.emailSender
          .sendVerificationCode({ to: normalizedEmail, code })
          .catch((err) => app.log.warn({ err }, 'participant verification code send failed'));
      }

      reply.code(201);
      return { challengeId };
    },
  );

  // Step two: only once the code is proved is the fingerprint compared with the group's members. An
  // address that has joined is told so, one that verified a code-only membership is refused, and a new one
  // gets a signup token.
  app.post<{ Body: EmailConfirmBody }>(
    '/auth/email/confirm',
    { schema: emailConfirmSchema, preHandler: emailConfirmRateLimit },
    async (request, reply) => {
      const { challengeId, code } = request.body;

      const result = await confirmEmailChallenge(app.redis, challengeId, code);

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
      if (result.context.purpose !== 'participant_join') {
        reply.code(400);
        return { error: 'invalid_or_expired_challenge' };
      }
      const { initiativeId, digest, inviteEnding } = result.context;

      const existing = await findParticipantByDigest(app.db, initiativeId, digest);
      if (existing) {
        return { outcome: existing.isOrganizer ? 'organizer' : 'existing' };
      }
      if (await membershipAlreadyVerified(app.db, initiativeId, digest)) {
        reply.code(409);
        return { error: 'identity_already_used' };
      }

      if (!isCurrentCode({ inviteEnding: await readInviteEnding(app.db, initiativeId, app.keyManager) }, inviteEnding)) {
        reply.code(409);
        return { error: INVITE_CODE_CHANGED };
      }

      const signupToken = await issueSignupToken(app.redis, {
        initiativeId,
        digest,
        method: 'email_code',
        inviteEnding,
      });
      return { outcome: 'new', signupToken };
    },
  );

  // Confirming a code-only membership with the work email, without a session. The start matches a join's:
  // the same domain check, the same per-address limit, the same silent blocklist, and no comparison with
  // members.
  app.post<{ Body: EmailStartBody }>(
    '/auth/membership/email/start',
    { schema: emailStartSchema, preHandler: emailStartRateLimit },
    async (request, reply) => {
      const { initiativeId, email } = request.body;
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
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
      if (!(await consumeToken(app.redis, `ratelimit:email-start:to:${hashRateLimitEmail(normalizedEmail)}`, EMAIL_START_RECIPIENT_LIMITS))) {
        reply.code(429);
        return { error: 'too_many_requests' };
      }
      const initiativeKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiativeId);
      const digest = computeIdentityDigest(initiativeKey, normalizedEmail);
      const blocked = await isEmailBlocked(app.db, initiativeId, digest);
      const code = generateVerificationCode();
      const challengeId = await createEmailChallenge(app.redis, {
        code,
        context: { purpose: 'membership_verify', initiativeId, digest },
      });
      if (!blocked) {
        void app.emailSender
          .sendVerificationCode({ to: normalizedEmail, code })
          .catch((err) => app.log.warn({ err }, 'membership verification code send failed'));
      }
      reply.code(201);
      return { challengeId };
    },
  );

  // After the code is proved, signs the member's blinded request instead of issuing a signup token. An
  // address already used for this in the group is refused.
  app.post<{ Body: MembershipCodeBody }>(
    '/auth/membership/email/code',
    { schema: membershipCodeSchema, preHandler: emailConfirmRateLimit },
    async (request, reply) => {
      const { challengeId, code, epoch, blindedMessage } = request.body;
      const blinded = decodeBlinded(blindedMessage);
      if (!blinded) {
        reply.code(400);
        return { error: 'invalid_blinded_message' };
      }
      const result = await confirmEmailChallenge(app.redis, challengeId, code);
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
      if (result.context.purpose !== 'membership_verify') {
        reply.code(400);
        return { error: 'invalid_or_expired_challenge' };
      }
      const initiative = await findInitiativeById(app.db, result.context.initiativeId, app.keyManager);
      if (!initiative || !membershipVerifyOpen(initiative)) {
        reply.code(403);
        return { error: 'membership_verify_unavailable' };
      }
      const signed = await verifyMembershipAndSign(app.db, app.keyManager, initiative, result.context.digest, epoch, blinded);
      if (signed.outcome === 'used') {
        reply.code(409);
        return { error: 'identity_already_used' };
      }
      if (signed.outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (signed.outcome === 'invalid') {
        reply.code(400);
        return { error: 'invalid_blinded_message' };
      }
      return { epoch: signed.epoch, signature: signed.signature };
    },
  );
}
