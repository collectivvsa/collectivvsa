// Proving a work address by sending a message with four words, to join, to confirm a code-only membership,
// or to create a group. The message is checked in memory and not stored or logged here. Whether the
// address has already joined is checked only after the message is proved.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config.js';
import { findInitiativeById, isEmailBlocked, type Initiative } from '../../initiatives/repository.js';
import { INVITE_CODE_CHANGED, INVITE_CODE_NOT_CURRENT, inviteEndingProperty, isCurrentCode } from '../../initiatives/inviteEnding.js';
import { consumeInitiativeDraft, peekInitiativeDraft } from '../../initiatives/draft.js';
import { createInitiativeWithOrganizer, organizerCredentialRefusal } from '../../initiatives/createWithOrganizer.js';
import { organizerKeysSchema, type OrganizerKeys } from '../e2eeCredential.js';
import { findParticipantByDigest } from '../../participants/repository.js';
import { computeIdentityDigest } from '../../secrets/identityDigest.js';
import { byIp, rateLimit } from '../../lib/rateLimitHook.js';
import { EMAIL_CONFIRM_LIMITS, EMAIL_START_LIMITS, MASS_INVITE_INITIATIVE_LIMITS } from '../../lib/rateLimits.js';
import { decodeBlinded, membershipAlreadyVerified, verifyMembershipAndSign } from '../../vouch/membership.js';
import { issueSignupToken } from '../signupToken.js';
import { changeSentWords, claimSentAttempt, createSentChallenge, deleteSentChallenge, type SentChallengeContext } from './challenge.js';
import { createDohKeyLookup } from './dnsKey.js';
import { createTenantLookup } from './tenant.js';
import { verifySentMessage } from './verifySentMessage.js';
import { WORD_CATEGORIES, WORD_COUNT, type SentCodeLanguage, type WordCategory } from './words.js';

const MAX_BODY_BASE64 = 11 * 1024 * 1024;
const CONFIRM_BODY_LIMIT = 12 * 1024 * 1024;

const categoryProperty = { type: 'string', enum: WORD_CATEGORIES } as const;

const startSchema = {
  body: {
    type: 'object',
    required: ['initiativeId'],
    additionalProperties: false,
    properties: {
      initiativeId: { type: 'string', minLength: 1, maxLength: 32 },
      lang: { type: 'string', enum: ['en', 'es'] },
      category: categoryProperty,
    },
  },
} as const;

interface StartBody {
  initiativeId: string;
  lang?: SentCodeLanguage;
  category?: WordCategory;
}

const joinStartSchema = {
  body: { ...startSchema.body, properties: { ...startSchema.body.properties, inviteEnding: inviteEndingProperty } },
} as const;

interface JoinStartBody extends StartBody {
  inviteEnding?: string;
}

const wordsSchema = {
  body: {
    type: 'object',
    required: ['challengeId'],
    additionalProperties: false,
    properties: {
      challengeId: { type: 'string', minLength: 1, maxLength: 64 },
      lang: { type: 'string', enum: ['en', 'es'] },
      category: categoryProperty,
      index: { type: 'integer', minimum: 0, maximum: WORD_COUNT - 1 },
    },
  },
} as const;

interface WordsBody {
  challengeId: string;
  lang?: SentCodeLanguage;
  category?: WordCategory;
  index?: number;
}

const messageProperties = {
  challengeId: { type: 'string', minLength: 1, maxLength: 64 },
  headers: { type: 'string', minLength: 1, maxLength: 64 * 1024 },
  body: { type: 'string', maxLength: MAX_BODY_BASE64, pattern: '^[A-Za-z0-9+/=]*$' },
} as const;

const confirmSchema = {
  body: { type: 'object', required: ['challengeId', 'headers'], additionalProperties: false, properties: messageProperties },
} as const;

interface ConfirmBody {
  challengeId: string;
  headers: string;
  body?: string;
}

const organizerConfirmSchema = {
  body: {
    type: 'object',
    required: ['challengeId', 'headers'],
    additionalProperties: false,
    properties: { ...messageProperties, organizerCredential: organizerKeysSchema },
  },
} as const;

interface OrganizerConfirmBody extends ConfirmBody {
  organizerCredential?: OrganizerKeys;
}

const membershipConfirmSchema = {
  body: {
    type: 'object',
    required: ['challengeId', 'headers', 'epoch', 'blindedMessage'],
    additionalProperties: false,
    properties: {
      ...messageProperties,
      epoch: { type: 'integer' },
      blindedMessage: { type: 'string', minLength: 1, maxLength: 1024, pattern: '^[A-Za-z0-9_-]+$' },
    },
  },
} as const;

interface MembershipConfirmBody extends ConfirmBody {
  epoch: number;
  blindedMessage: string;
}

const organizerStartSchema = {
  body: {
    type: 'object',
    required: ['draftToken'],
    additionalProperties: false,
    properties: {
      draftToken: { type: 'string', minLength: 1, maxLength: 128 },
      lang: { type: 'string', enum: ['en', 'es'] },
      category: categoryProperty,
    },
  },
} as const;

interface OrganizerStartBody {
  draftToken: string;
  lang?: SentCodeLanguage;
  category?: WordCategory;
}

type MemberPurpose = Exclude<SentChallengeContext['purpose'], 'organizer_create'>;

type Proof = { ok: true; initiative: Initiative; digest: string; inviteEnding: string | null } | { ok: false; status: number; error: string };

export async function registerSentCodeRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const lookupKey = createDohKeyLookup();
  const lookupTenant = createTenantLookup();

  const startRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'sent-start:ip', limits: EMAIL_START_LIMITS, identify: byIp },
    {
      keyPrefix: 'sent-start:initiative',
      limits: MASS_INVITE_INITIATIVE_LIMITS,
      identify: (request: FastifyRequest) => (request.body as StartBody).initiativeId,
    },
  ]);
  const confirmRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'sent-confirm:ip', limits: EMAIL_START_LIMITS, identify: byIp },
    {
      keyPrefix: 'sent-confirm:challenge',
      limits: EMAIL_CONFIRM_LIMITS,
      identify: (request: FastifyRequest) => (request.body as ConfirmBody).challengeId,
    },
  ]);

  function verifyMessage(
    body: ConfirmBody,
    claim: { words: string[]; issuedAt: number | null; draws: number[] },
    expectedDomain: string,
  ) {
    return verifySentMessage({
      headerText: body.headers,
      body: body.body ? Buffer.from(body.body, 'base64') : null,
      expectedDomain,
      words: claim.words,
      lookupKey,
      lookupTenant,
      issuedAtSeconds: claim.issuedAt,
      draws: claim.draws,
    });
  }

  async function start(request: FastifyRequest<{ Body: JoinStartBody }>, reply: FastifyReply, purpose: MemberPurpose) {
    const { initiativeId, lang = 'en', category = 'mixed', inviteEnding } = request.body;
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }
    const joining = purpose === 'participant_join';
    if (joining && !isCurrentCode(initiative, inviteEnding)) {
      reply.code(403);
      return { error: INVITE_CODE_NOT_CURRENT };
    }
    if (initiative.verificationMethod !== 'email_code') {
      reply.code(400);
      return { error: 'wrong_verification_method' };
    }
    const context: SentChallengeContext = purpose === 'participant_join'
      ? { purpose, initiativeId, inviteEnding: initiative.inviteEnding }
      : { purpose, initiativeId };
    const { challengeId, words } = await createSentChallenge(app.redis, { lang, category, context });
    reply.code(201);
    return { challengeId, words };
  }

  // Checks the message, then fingerprints its address. A blocked address gets the same answer as a message
  // that could not be confirmed, with the challenge kept and the try counted, so the answer does not show
  // who is blocked.
  async function prove(body: ConfirmBody, purpose: MemberPurpose): Promise<Proof> {
    const claim = await claimSentAttempt(app.redis, body.challengeId);
    if (claim.outcome === 'not_found') return { ok: false, status: 400, error: 'invalid_or_expired_challenge' };
    if (claim.outcome === 'too_many_attempts') return { ok: false, status: 400, error: 'too_many_attempts' };
    if (claim.context.purpose === 'organizer_create' || claim.context.purpose !== purpose) {
      return { ok: false, status: 400, error: 'invalid_or_expired_challenge' };
    }

    const initiative = await findInitiativeById(app.db, claim.context.initiativeId, app.keyManager);
    if (!initiative || initiative.verificationMethod !== 'email_code') {
      return { ok: false, status: 400, error: 'invalid_or_expired_challenge' };
    }

    let error: string | null = null;
    let digest = '';
    try {
      const result = await verifyMessage(body, claim, initiative.domain);
      if (result.ok) {
        const identityKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiative.id);
        digest = computeIdentityDigest(identityKey, result.address);
        if (await isEmailBlocked(app.db, initiative.id, digest)) error = 'sent_not_confirmed';
      } else {
        error = `sent_${result.reason}`;
      }
    } catch {
      app.log.warn('sent-code check failed unexpectedly');
      error = 'sent_not_confirmed';
    }

    if (error !== null) {
      if (claim.lastAttempt) {
        await deleteSentChallenge(app.redis, body.challengeId);
        return { ok: false, status: 400, error: 'too_many_attempts' };
      }
      return { ok: false, status: 400, error };
    }
    await deleteSentChallenge(app.redis, body.challengeId);
    const inviteEnding = claim.context.purpose === 'participant_join' ? (claim.context.inviteEnding ?? null) : null;
    return { ok: true, initiative, digest, inviteEnding };
  }

  app.post<{ Body: JoinStartBody }>('/auth/email/sent/start', { schema: joinStartSchema, preHandler: startRateLimit }, (request, reply) =>
    start(request, reply, 'participant_join'),
  );

  const wordsRateLimit = rateLimit(app.redis, [{ keyPrefix: 'sent-words:ip', limits: EMAIL_START_LIMITS, identify: byIp }]);

  app.post<{ Body: WordsBody }>('/auth/email/sent/words', { schema: wordsSchema, preHandler: wordsRateLimit }, async (request, reply) => {
    const { challengeId, lang = 'en', category = 'mixed', index } = request.body;
    const changed = await changeSentWords(app.redis, { challengeId, lang, category, index: index ?? null });
    if (changed.outcome === 'not_found') {
      reply.code(400);
      return { error: 'invalid_or_expired_challenge' };
    }
    if (changed.outcome === 'too_many_changes') {
      reply.code(400);
      return { error: 'too_many_new_words' };
    }
    if (changed.context.purpose === 'organizer_create' && !(await peekInitiativeDraft(app.redis, changed.context.draftToken))) {
      await deleteSentChallenge(app.redis, challengeId);
      reply.code(400);
      return { error: 'invalid_or_expired_draft' };
    }
    return { words: changed.words };
  });

  // Only after the message is proved is the fingerprint compared with the group's members. A new address
  // gets a signup token recorded exactly as an email code join.
  app.post<{ Body: ConfirmBody }>(
    '/auth/email/sent/confirm',
    { schema: confirmSchema, preHandler: confirmRateLimit, bodyLimit: CONFIRM_BODY_LIMIT },
    async (request, reply) => {
      const proof = await prove(request.body, 'participant_join');
      if (!proof.ok) {
        reply.code(proof.status);
        return { error: proof.error };
      }
      const { initiative, digest, inviteEnding } = proof;
      const existing = await findParticipantByDigest(app.db, initiative.id, digest);
      if (existing) return { outcome: existing.isOrganizer ? 'organizer' : 'existing' };
      if (await membershipAlreadyVerified(app.db, initiative.id, digest)) {
        reply.code(409);
        return { error: 'identity_already_used' };
      }
      if (!isCurrentCode(initiative, inviteEnding)) {
        reply.code(409);
        return { error: INVITE_CODE_CHANGED };
      }
      const signupToken = await issueSignupToken(app.redis, { initiativeId: initiative.id, digest, method: 'email_code', inviteEnding });
      return { outcome: 'new', signupToken };
    },
  );

  app.post<{ Body: StartBody }>(
    '/auth/membership/email/sent/start',
    { schema: startSchema, preHandler: startRateLimit },
    (request, reply) => start(request, reply, 'membership_verify'),
  );

  // After the message is proved, signs the member's blinded request. An address already used for this is
  // refused.
  app.post<{ Body: MembershipConfirmBody }>(
    '/auth/membership/email/sent/confirm',
    { schema: membershipConfirmSchema, preHandler: confirmRateLimit, bodyLimit: CONFIRM_BODY_LIMIT },
    async (request, reply) => {
      const blinded = decodeBlinded(request.body.blindedMessage);
      if (!blinded) {
        reply.code(400);
        return { error: 'invalid_blinded_message' };
      }
      const proof = await prove(request.body, 'membership_verify');
      if (!proof.ok) {
        reply.code(proof.status);
        return { error: proof.error };
      }
      const signed = await verifyMembershipAndSign(app.db, app.keyManager, proof.initiative, proof.digest, request.body.epoch, blinded);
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

  // Creating a group: the address comes from the signed message, and the group is created only after it is
  // proved, with the address as the organizer's identity fingerprint.
  const organizerStartRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'organizer-sent-start:ip', limits: EMAIL_START_LIMITS, identify: byIp },
  ]);

  app.post<{ Body: OrganizerStartBody }>(
    '/auth/organizer/email/sent/start',
    { schema: organizerStartSchema, preHandler: organizerStartRateLimit },
    async (request, reply) => {
      const { draftToken, lang = 'en', category = 'mixed' } = request.body;
      const draft = await peekInitiativeDraft(app.redis, draftToken);
      if (!draft) {
        reply.code(400);
        return { error: 'invalid_or_expired_draft' };
      }
      if (draft.verificationMethod !== 'email_code') {
        reply.code(400);
        return { error: 'wrong_verification_method' };
      }
      const { challengeId, words } = await createSentChallenge(app.redis, {
        lang,
        category,
        context: { purpose: 'organizer_create', draftToken },
      });
      reply.code(201);
      return { challengeId, words };
    },
  );

  app.post<{ Body: OrganizerConfirmBody }>(
    '/auth/organizer/email/sent/confirm',
    { schema: organizerConfirmSchema, preHandler: confirmRateLimit, bodyLimit: CONFIRM_BODY_LIMIT },
    async (request, reply) => {
      const body = request.body;
      const credentialRefused = await organizerCredentialRefusal(app, request.body.organizerCredential, { required: true });
      if (credentialRefused) {
        reply.code(credentialRefused.status);
        return { error: credentialRefused.error };
      }
      const claim = await claimSentAttempt(app.redis, body.challengeId);
      if (claim.outcome === 'not_found') {
        reply.code(400);
        return { error: 'invalid_or_expired_challenge' };
      }
      if (claim.outcome === 'too_many_attempts') {
        reply.code(400);
        return { error: 'too_many_attempts' };
      }
      if (claim.context.purpose !== 'organizer_create') {
        reply.code(400);
        return { error: 'invalid_or_expired_challenge' };
      }
      const { draftToken } = claim.context;
      const draft = await peekInitiativeDraft(app.redis, draftToken);
      if (!draft || draft.verificationMethod !== 'email_code') {
        await deleteSentChallenge(app.redis, body.challengeId);
        reply.code(400);
        return { error: 'invalid_or_expired_draft' };
      }

      let address: string | null = null;
      let error: string | null = null;
      try {
        const result = await verifyMessage(body, claim, draft.domain);
        if (result.ok) address = result.address;
        else error = `sent_${result.reason}`;
      } catch {
        app.log.warn('sent-code check failed unexpectedly');
        error = 'sent_not_confirmed';
      }
      if (error !== null || address === null) {
        reply.code(400);
        if (claim.lastAttempt) {
          await deleteSentChallenge(app.redis, body.challengeId);
          return { error: 'too_many_attempts' };
        }
        return { error: error ?? 'sent_not_confirmed' };
      }
      await deleteSentChallenge(app.redis, body.challengeId);

      const consumed = await consumeInitiativeDraft(app.redis, draftToken);
      if (!consumed) {
        reply.code(400);
        return { error: 'invalid_or_expired_draft' };
      }
      const created = await createInitiativeWithOrganizer(
        app,
        config,
        reply,
        {
          title: consumed.title,
          domain: consumed.domain,
          verificationMethod: consumed.verificationMethod,
          hasExistingUnion: consumed.hasExistingUnion,
          codeIsEnough: consumed.codeIsEnough === true,
        },
        {
          policyVersion: consumed.policyVersion ?? null,
          policyTextSha256: consumed.policyTextSha256 ?? null,
          policyTextLanguage: consumed.policyTextLanguage ?? null,
        },
        { value: address },
        body.organizerCredential!,
      );
      reply.code(201);
      return created;
    },
  );
}
