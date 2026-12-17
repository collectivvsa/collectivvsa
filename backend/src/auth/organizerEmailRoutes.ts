// Creating a group by work email and a six-digit code. The organizer's address must be on the group's
// domain and travels sealed in the challenge. The group is created only after the code is confirmed, and
// the address becomes the organizer's identity fingerprint.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { consumeInitiativeDraft, peekInitiativeDraft } from '../initiatives/draft.js';
import { createInitiativeWithOrganizer, organizerCredentialRefusal } from '../initiatives/createWithOrganizer.js';
import { organizerKeysSchema, type OrganizerKeys } from './e2eeCredential.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { hashRateLimitEmail } from '../lib/hashClientIp.js';
import { EMAIL_CONFIRM_LIMITS, EMAIL_START_LIMITS, EMAIL_START_RECIPIENT_LIMITS } from '../lib/rateLimits.js';
import { normalizeEmail } from './normalizeEmail.js';
import { confirmEmailChallenge, createEmailChallenge, generateVerificationCode } from './emailChallenge.js';
import { openChallengeIdentity, sealChallengeIdentity } from './challengeIdentity.js';
import { EmailSendError } from '../notifications/emailSender.js';

const startSchema = {
  body: {
    type: 'object',
    required: ['draftToken', 'email'],
    additionalProperties: false,
    properties: {
      draftToken: { type: 'string', minLength: 1, maxLength: 128 },
      email: { type: 'string', format: 'email', maxLength: 320 },
    },
  },
} as const;

interface StartBody {
  draftToken: string;
  email: string;
}

const confirmSchema = {
  body: {
    type: 'object',
    required: ['challengeId', 'code'],
    additionalProperties: false,
    properties: {
      challengeId: { type: 'string', minLength: 1, maxLength: 64 },
      code: { type: 'string', pattern: '^[0-9]{6}$' },
      organizerCredential: organizerKeysSchema,
    },
  },
} as const;

interface ConfirmBody {
  challengeId: string;
  code: string;
  organizerCredential?: OrganizerKeys;
}

export async function registerOrganizerEmailRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const startRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'organizer-email-start:ip', limits: EMAIL_START_LIMITS, identify: byIp },
  ]);

  const confirmRateLimit = rateLimit(app.redis, [
    {
      keyPrefix: 'organizer-email-confirm:challenge',
      limits: EMAIL_CONFIRM_LIMITS,
      identify: (request) => (request.body as ConfirmBody).challengeId,
    },
  ]);

  // Checks the domain, limits code requests per address by a keyed hash of it, seals the address and sends
  // the code.
  app.post<{ Body: StartBody }>(
    '/auth/organizer/email/start',
    { schema: startSchema, preHandler: startRateLimit },
    async (request, reply) => {
      const { draftToken, email } = request.body;

      const draft = await peekInitiativeDraft(app.redis, draftToken);
      if (!draft) {
        reply.code(400);
        return { error: 'invalid_or_expired_draft' };
      }
      if (draft.verificationMethod !== 'email_code') {
        reply.code(400);
        return { error: 'wrong_verification_method' };
      }

      const normalizedEmail = normalizeEmail(email);
      const emailDomain = normalizedEmail.split('@')[1];
      if (emailDomain !== draft.domain) {
        reply.code(400);
        return { error: 'domain_mismatch' };
      }

      if (!(await consumeToken(app.redis, `ratelimit:email-start:to:${hashRateLimitEmail(normalizedEmail)}`, EMAIL_START_RECIPIENT_LIMITS))) {
        reply.code(429);
        return { error: 'too_many_requests' };
      }

      const code = generateVerificationCode();
      const challengeId = await createEmailChallenge(app.redis, {
        code,
        context: {
          purpose: 'organizer_create',
          draftToken,
          sealedIdentity: config.jwtSigningSecret ? sealChallengeIdentity(config.jwtSigningSecret, normalizedEmail) : undefined,
        },
      });

      // A send the mail provider refuses is answered code_not_sent, so the organizer is told the code did not
      // go and can pick another way to confirm. Their answers stay in the draft.
      try {
        await app.emailSender.sendVerificationCode({ to: normalizedEmail, code });
      } catch (err) {
        request.log.warn({ err }, 'organizer verification code send failed');
        reply.code(err instanceof EmailSendError && err.recipientInactive ? 422 : 502);
        return { error: 'code_not_sent' };
      }

      reply.code(201);
      return { challengeId };
    },
  );

  // Checks the browser-made organizer credential, then the code. If the sealed address cannot be opened,
  // the group is not created. Only then is the draft used.
  app.post<{ Body: ConfirmBody }>(
    '/auth/organizer/email/confirm',
    { schema: confirmSchema, preHandler: confirmRateLimit },
    async (request, reply) => {
    const { challengeId, code } = request.body;
    const credentialRefused = await organizerCredentialRefusal(app, request.body.organizerCredential, { required: true });
    if (credentialRefused) {
      reply.code(credentialRefused.status);
      return { error: credentialRefused.error };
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
    if (result.context.purpose !== 'organizer_create') {
      reply.code(400);
      return { error: 'invalid_or_expired_challenge' };
    }

    const provenEmail =
      result.context.sealedIdentity && config.jwtSigningSecret
        ? openChallengeIdentity(config.jwtSigningSecret, result.context.sealedIdentity)
        : null;
    if (!provenEmail) {
      reply.code(400);
      return { error: 'identity_proof_unavailable' };
    }

    const draft = await consumeInitiativeDraft(app.redis, result.context.draftToken);
    if (!draft) {
      reply.code(400);
      return { error: 'invalid_or_expired_draft' };
    }

    const created = await createInitiativeWithOrganizer(
      app,
      config,
      reply,
      {
        title: draft.title,
        domain: draft.domain,
        verificationMethod: draft.verificationMethod,
        hasExistingUnion: draft.hasExistingUnion,
        codeIsEnough: draft.codeIsEnough === true,
      },
      {
        policyVersion: draft.policyVersion ?? null,
        policyTextSha256: draft.policyTextSha256 ?? null,
        policyTextLanguage: draft.policyTextLanguage ?? null,
      },
      { value: provenEmail },
      request.body.organizerCredential!,
    );
    reply.code(201);
    return created;
  });
}
