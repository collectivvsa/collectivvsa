import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { memberParticipantId, type MemberAuth } from '../auth/memberSeat.js';
import { isLead } from '../auth/lead.js';
import { canReadVerified } from '../auth/verified.js';
import {
  acknowledgeRecoveryCode,
  advanceReadMarkers,
  dismissIdentityNotice,
  findLeadNames,
  findParticipantForContactReset,
  readMarkersFor,
  readUsernameForRecovery,
  recordPolicyAcceptance,
  type ReadChannel,
  unreadCountsFor,
} from './repository.js';
import { SPENT_CODE_BACKSTOP_MS } from '../auth/recoveryCode.js';
import { verifyPasswordOrDummy } from '../auth/passwordVerify.js';
import {
  issueSession,
  sessionStillCurrent,
  sessionStillCurrentLocked,
  revokeAllForSubject,
  withSubjectRevocationLock,
  unlockOf,
  revokeReplacedSession,
} from '../auth/session.js';
import { isMainOrganizer, memberWriteRefusal } from '../auth/lead.js';
import { clearParticipantRefreshCookie, PARTICIPANT_REFRESH_COOKIE, setParticipantRefreshCookie } from '../auth/cookies.js';
import { consumeSignupToken, issueSignupToken, type SignupTokenPayload } from '../auth/signupToken.js';
import {
  countMeetingCommitments,
  countPledges,
  countStrikeCommitments,
  findInitiativeById,
  isInitiativeFrozen,
  mutateUnlessInitiativeFrozen,
} from '../initiatives/repository.js';
import { rateLimit, byIp } from '../lib/rateLimitHook.js';
import { LOCALES, type Locale } from '../i18n/locale.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { WRITE_LIMITS, LOGIN_LIMITS, SIGNUP_IP_LIMITS, SIGNUP_IDENTITY_LIMITS, ROSTER_READ_LIMITS, RECOVERY_LINK_SUBJECT_LIMITS } from '../lib/rateLimits.js';
import { SMALL_GROUP_THRESHOLD } from '../lib/smallGroup.js';
import { publishDisconnectSubject, publishRealtimeEvent, type RealtimeEvent } from '../realtime/publish.js';
import { countSnapshot, countsAreSplit } from '../vouch/counts.js';
import { revokeSubjectAccessTokens } from '../auth/tokenRevocation.js';
import {
  consumeRecoveryRequest,
  createRecoveryRequest,
  findLiveRecoveryRequest,
  findRecoveryRequest,
  forgetRecoveryRequestsForSubject,
  generateRecoveryRequestToken,
  parseRecoveryRequestToken,
  verifyRecoveryRequest,
} from '../auth/recoveryRequests.js';
import { enqueueRecoveryLink, enqueueSeatRequestNotice, type SeatRequestStage } from '../notifications/queue.js';
import { policyAssentIncomplete, policyAssentLanguage, policyAssentMismatch } from '../lib/policyAssent.js';
import {
  acceptedOrganizerPolicyVersion,
  organizerCredentialStillLive,
  recordOrganizerPolicyAcceptance,
} from '../auth/organizerCredentials.js';
import {
  acceptedCoOrganizerId,
  approveReissue,
  cancelReissue,
  countAcceptedCoOrganizers,
  findLiveReissue,
  displayNameForParticipant,
  sealedNameForParticipant,
  reclaimableByParticipant,
  REISSUE_WINDOW_DAYS,
  requestReissue,
} from '../auth/organizerKeyReissue.js';
import { remintOrganizerKeyForClaimant, transferOrganizerToClaimant } from '../auth/organizerTransfer.js';
import { organizerRecoverySelectorTaken } from '../auth/organizerCredentials.js';
import {
  countCheckedIn,
  countParticipants,
  DuplicateIdentityError,
  findMembersForWall,
  findParticipantsForOrganizer,
  findParticipantSelf,
  InitiativeFrozenError,
  insertParticipant,
  isUsernameTaken,
  recoverySelectorTaken,
  storeMemberKeys,
  findMemberKeysById,
  findRecoveryKeysBySelector,
  findRedeemedBySpentSelector,
  redeemRecoveryCodeKeepingKeys,
  resetPasswordWithNewKeys,
  setRecoveryCodeWithKey,
  leaveInitiative,
  OrganizerCannotLeaveError,
  MEMBERS_WALL_MAX_PAGE_SIZE,
  MEMBERS_WALL_PAGE_SIZE,
  PARTICIPANTS_MAX_PAGE_SIZE,
  PARTICIPANTS_PAGE_SIZE,
  ackCoOrganizerOutcome,
  answerCoOrganizerInvite,
  inviteCoOrganizer,
  pendingCoOrganizerOutcomes,
  revokeCoOrganizer,
  endVerifiedMark,
  setParticipantAvatar,
  setCoOrganizerEmblem,
  ackCoOrganizerRevoked,
  updateParticipantUsername,
  rosterVisibleAsOf,
  summarizeParticipants,
  findParticipantCredentialById,
  updateNotifyPreference,
  UsernameTakenError,
  type LeaveImpact,
} from './repository.js';
import { AVATAR_KEYS } from '../avatars.js';
import {
  hashSignIn,
  LOCKED_KEY_PATTERN,
  memberKeysSchema,
  organizerKeysSchema,
  type OrganizerKeys,
  passwordSaltFor,
  RECOVERY_SELECTOR_PATTERN,
  SIGN_IN_PATTERN,
  type MemberKeys,
} from '../auth/e2eeCredential.js';
import { clearEndorsementsByAuthor } from '../posts/repository.js';
import { isValidEmblem } from '../initiatives/emblems.js';
import { recordAppearancePick } from '../admin/appearancePicks.js';
import { nameKeyFrom, storedNameHash, USERNAME_HASH_PATTERN } from './username.js';
import { KEY_NOT_NEWEST, SEALED_TEXT, SEALED_USERNAME_MAX, SELF_SEALED_USERNAME, sealedUnderOldKey } from '../posts/sealedText.js';
import { readSealedUsername, writeSealedUsername } from './repository.js';

const signupSchema = {
  body: {
    type: 'object',
    required: ['signupToken', 'ageAttested', 'usAttested', 'acceptTerms'],
    additionalProperties: false,
    properties: {
      signupToken: { type: 'string', minLength: 1 },
      username: { type: 'string', minLength: 3, maxLength: 32, pattern: '^[a-zA-Z0-9_.-]+$' },
      usernameHash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
      credential: memberKeysSchema,
      usernameSelf: { type: 'string', pattern: SELF_SEALED_USERNAME },
      notifyEmail: { type: ['string', 'null'], minLength: 1, maxLength: 256 },
      notifyPhone: { type: ['string', 'null'], minLength: 1, maxLength: 256 },
      ageAttested: { type: 'boolean' },
      usAttested: { type: 'boolean' },
      acceptTerms: { type: 'boolean' },
      acceptedPolicyVersion: { type: 'string', minLength: 1, maxLength: 100 },
      acceptedPolicyTextSha256: { type: 'string', minLength: 64, maxLength: 64 },
      acceptedPolicyLanguage: { type: 'string', minLength: 2, maxLength: 16 },
    },
  },
} as const;

interface SignupBody {
  signupToken: string;
  username?: string;
  usernameHash?: string;
  usernameSelf?: string;
  credential?: MemberKeys;
  notifyEmail?: string | null;
  notifyPhone?: string | null;
  ageAttested: boolean;
  usAttested: boolean;
  acceptTerms: boolean;
  acceptedPolicyVersion?: string;
  acceptedPolicyTextSha256?: string;
  acceptedPolicyLanguage?: string;
}

const acceptPolicySchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      acceptedPolicyVersion: { type: 'string', minLength: 1, maxLength: 100 },
      acceptedPolicyTextSha256: { type: 'string', minLength: 64, maxLength: 64 },
      acceptedPolicyLanguage: { type: 'string', minLength: 2, maxLength: 16 },
    },
  },
} as const;

const notifyPreferenceSchema = {
  body: {
    type: 'object',
    required: [],
    additionalProperties: false,
    properties: {
      notifyEmail: { type: ['string', 'null'], minLength: 1, maxLength: 256 },
      signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
      notifyEmailDigests: { type: 'boolean' },
      notifyPhone: { type: ['string', 'null'], minLength: 1, maxLength: 256 },
      notifyLang: { type: ['string', 'null'], enum: [...LOCALES, null] },
    },
  },
} as const;

interface NotifyPreferenceBody {
  notifyEmail?: string | null;
  notifyEmailDigests?: boolean;
  notifyPhone?: string | null;
  notifyLang?: Locale | null;
  signIn?: string;
}

const avatarSchema = {
  body: {
    type: 'object',
    required: ['avatar'],
    additionalProperties: false,
    properties: {
      avatar: { type: 'string', enum: [...AVATAR_KEYS] },
    },
  },
} as const;

interface AvatarBody {
  avatar: string;
}

type CommitmentKind = 'strike' | 'meeting' | 'pledge';

function commitmentEvent(kind: CommitmentKind, count: number): RealtimeEvent {
  switch (kind) {
    case 'strike':
      return { type: 'strike_commitment_updated', count };
    case 'meeting':
      return { type: 'meeting_commitment_updated', count };
    case 'pledge':
      return { type: 'pledge_commitment_updated', count };
  }
}

function countCommitments(app: FastifyInstance, kind: CommitmentKind, initiativeId: string): Promise<number> {
  if (kind === 'strike') return countStrikeCommitments(app.db, initiativeId);
  if (kind === 'meeting') return countMeetingCommitments(app.db, initiativeId);
  return countPledges(app.db, initiativeId);
}

async function broadcastCommitmentCount(app: FastifyInstance, initiativeId: string, kind: CommitmentKind): Promise<void> {
  const [count, participants] = await Promise.all([
    countCommitments(app, kind, initiativeId),
    countParticipants(app.db, initiativeId),
  ]);
  if (participants >= SMALL_GROUP_THRESHOLD) {
    await publishRealtimeEvent(app.redis, initiativeId, commitmentEvent(kind, count), 'all');
  } else {
    app.realtimeCountThrottle.schedule(`${initiativeId}:${kind}-leave`, async () => {
      await publishRealtimeEvent(app.redis, initiativeId, commitmentEvent(kind, await countCommitments(app, kind, initiativeId)), 'all');
    });
  }
}

async function broadcastLeaveEffects(app: FastifyInstance, initiativeId: string, impact: LeaveImpact): Promise<void> {
  try {
    for (const postId of impact.authoredPostIds) {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_deleted', postId }, 'all');
    }
    for (const postId of impact.authoredRoomPostIds) {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_deleted', postId }, 'lead');
    }
    for (const postId of impact.authoredVerifiedPostIds) {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_deleted', postId }, 'verified');
    }
    await broadcastCommitmentCount(app, initiativeId, 'strike');
    await broadcastCommitmentCount(app, initiativeId, 'meeting');
    await broadcastCommitmentCount(app, initiativeId, 'pledge');
    if (impact.wasCheckedIn) {
      const checkedInCount = await countCheckedIn(app.db, initiativeId);
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'checkin_count_updated', checkedInCount }, 'organizer');
    }
  } catch (err) {
    app.log.warn({ err }, 'leave broadcast failed');
  }
}

const readMarkersSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    minProperties: 1,
    properties: {
      feed: { type: 'string', format: 'date-time' },
      room: { type: 'string', format: 'date-time' },
      support: { type: 'string', format: 'date-time' },
      reportThreads: { type: 'string', format: 'date-time' },
      team: { type: 'string', format: 'date-time' },
      verified: { type: 'string', format: 'date-time' },
    },
  },
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string' } },
  },
} as const;

export async function registerParticipantRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const leaveRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'participant-leave', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  const rosterReadRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'roster-read', limits: ROSTER_READ_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  const recoverIpRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'participant-recover:ip', limits: LOGIN_LIMITS, identify: byIp },
  ]);
  const recoverSelectorRateLimit = rateLimit(app.redis, [
    {
      keyPrefix: 'participant-recover:selector',
      limits: LOGIN_LIMITS,
      identify: (request) => {
        const body = request.body as { selector?: string } | undefined;
        return typeof body?.selector === 'string' && new RegExp(RECOVERY_SELECTOR_PATTERN).test(body.selector) ? body.selector : null;
      },
    },
  ]);

  const selfWriteRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'participant-self-write', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  const signupIpRateLimit = rateLimit(app.redis, [{ keyPrefix: 'participant-signup', limits: SIGNUP_IP_LIMITS, identify: byIp }]);

  const MAX_USERNAME_CONFLICTS = 10;
  const usernameTakenReissueOrCap = async (
    reply: FastifyReply,
    payload: SignupTokenPayload,
  ): Promise<{ error: string; signupToken?: string }> => {
    const conflicts = (payload.conflicts ?? 0) + 1;
    if (conflicts > MAX_USERNAME_CONFLICTS) {
      reply.code(429);
      return { error: 'too_many_username_attempts' };
    }
    const freshSignupToken = await issueSignupToken(app.redis, { ...payload, conflicts });
    reply.code(409);
    return { error: 'username_taken', signupToken: freshSignupToken };
  };
  const storedHashForParticipant = async (participantId: string): Promise<string | null> => {
    const { rows } = await app.db.query<{ username_hash_enc: Buffer | null; username_enc: Buffer | null; content_dek_ref: string; initiative_id: string }>(
      `select p.username_hash_enc, p.username_enc, i.content_dek_ref, p.initiative_id
         from participants p join initiatives i on i.id = p.initiative_id where p.id = $1`,
      [participantId],
    );
    const row = rows[0];
    return row
      ? storedNameHash(app.keyManager, row.content_dek_ref, row.initiative_id, { usernameHashEnc: row.username_hash_enc, usernameEnc: row.username_enc })
      : null;
  };

  const resetSaltFor = async (initiativeId: string, participantId: string): Promise<string | null> => {
    const keys = await findMemberKeysById(app.db, participantId);
    if (keys?.passwordSalt) return keys.passwordSalt;
    const hash = await storedHashForParticipant(participantId);
    return hash ? passwordSaltFor(config, initiativeId, hash) : null;
  };

  const credentialRetryReissueOrCap = async (
    reply: FastifyReply,
    payload: SignupTokenPayload,
    error: 'stale_salt' | 'recovery_selector_taken',
  ): Promise<{ error: string; signupToken?: string }> => {
    const conflicts = (payload.conflicts ?? 0) + 1;
    if (conflicts > MAX_USERNAME_CONFLICTS) {
      reply.code(429);
      return { error: 'too_many_username_attempts' };
    }
    reply.code(409);
    return { error, signupToken: await issueSignupToken(app.redis, { ...payload, conflicts }) };
  };

  app.post<{ Body: SignupBody }>('/participants', { schema: signupSchema, preHandler: signupIpRateLimit }, async (request, reply) => {
    const { signupToken, credential, notifyEmail = null, notifyPhone = null, ageAttested, usAttested,
      acceptTerms, acceptedPolicyVersion, acceptedPolicyTextSha256, acceptedPolicyLanguage, usernameSelf } = request.body;
    const nameKey = nameKeyFrom(request.body);
    if (!nameKey) {
      reply.code(400);
      return { error: 'invalid_request' };
    }
    if (credential === undefined || usernameSelf === undefined) {
      reply.code(400);
      return { error: 'invalid_request' };
    }

    if (ageAttested !== true || usAttested !== true || acceptTerms !== true) {
      reply.code(400);
      return { error: 'attestations_required' };
    }

    const assentClaim = { acceptedPolicyVersion, acceptedPolicyTextSha256, acceptedPolicyLanguage };
    const assentIncomplete = policyAssentIncomplete(config, assentClaim);
    if (assentIncomplete) {
      reply.code(400);
      return assentIncomplete;
    }
    const assentMismatch = policyAssentMismatch(config, assentClaim);
    if (assentMismatch) {
      reply.code(409);
      return assentMismatch;
    }

    const payload = await consumeSignupToken(app.redis, signupToken);
    if (!payload) {
      reply.code(400);
      return { error: 'invalid_or_expired_signup_token' };
    }

    if (!(await consumeToken(app.redis, `ratelimit:participant-signup-id:${payload.digest}`, SIGNUP_IDENTITY_LIMITS))) {
      reply.code(429);
      return { error: 'too_many_requests' };
    }

    if (await isUsernameTaken(app.db, payload.initiativeId, nameKey, app.keyManager)) {
      return usernameTakenReissueOrCap(reply, payload);
    }
    const expected = passwordSaltFor(config, payload.initiativeId, nameKey.usernameHash);
    if (credential.salt !== expected) {
      return credentialRetryReissueOrCap(reply, payload, 'stale_salt');
    }
    if (await recoverySelectorTaken(app.db, credential.recovery.selector)) {
      return credentialRetryReissueOrCap(reply, payload, 'recovery_selector_taken');
    }

    const initiative = await findInitiativeById(app.db, payload.initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }

    if (typeof notifyPhone === 'string' && !config.smsNotificationsEnabled) {
      reply.code(400);
      return { error: 'sms_unavailable' };
    }

    const passwordHash = await hashSignIn(credential.signIn);
    const keys = {
      passwordHash,
      salt: credential.salt,
      publicKey: credential.publicKey,
      privateKeyByPassword: credential.privateKeyByPassword,
      recoverySelector: credential.recovery.selector,
      recoveryVerifierHash: await hashSignIn(credential.recovery.signIn),
      privateKeyByRecovery: credential.recovery.privateKeyByRecovery,
    };

    const wrapContact = async (value: string | null): Promise<Buffer | null> =>
      value ? app.keyManager.wrapDek(initiative.contactDekRef, value) : null;
    const [notifyEmailEnc, notifyPhoneEnc] = await Promise.all([wrapContact(notifyEmail), wrapContact(notifyPhone)]);

    try {
      const outcome = await mutateUnlessInitiativeFrozen(app.db, payload.initiativeId, async (client) => {
        const inserted = await insertParticipant(client, {
          initiativeId: payload.initiativeId,
          username: null,
          usernameHash: nameKey.usernameHash,
          passwordHash,
          identityDigest: payload.digest,
          identityMethod: payload.method,
          notifyEmailEnc,
          notifyPhoneEnc,
          assentAt: new Date(),
          policyVersion: acceptedPolicyVersion,
          policyTextSha256: acceptedPolicyTextSha256,
          policyTextLanguage: acceptedPolicyLanguage,
        }, app.keyManager);
        if (!(await storeMemberKeys(client, inserted.id, keys, 0))) {
          throw new Error('a member row inserted in this transaction did not take its keys');
        }
        if ((await writeSealedUsername(client, inserted.id, { self: usernameSelf }, nameKey.usernameHash, app.keyManager)) !== 'written') {
          throw new Error('a member row inserted in this transaction did not take the copy of its own name');
        }
        return inserted;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      reply.code(201);
      const recoveryCode = null;
      let accessToken: string | null = null;
      let unlock: { unlockSecret?: string } = {};
      try {
        const session = await issueSession(app.db, config, {
          initiativeId: payload.initiativeId,
          role: 'participant',
          subjectId: outcome.id,
        });
        await revokeReplacedSession(app.db, request.cookies[PARTICIPANT_REFRESH_COOKIE], { role: 'participant', subjectId: outcome.id });
        setParticipantRefreshCookie(reply, config, session.refreshToken, session.refreshExpiresAt);
        accessToken = session.accessToken;
        unlock = unlockOf(session);
      } catch (err) {
        app.log.warn({ err }, 'signup committed but no session was issued');
      }
      return { participantId: outcome.id, handle: outcome.handle, username: outcome.username, recoveryCode, accessToken, ...unlock };
    } catch (err) {
      if (err instanceof UsernameTakenError) {
        return usernameTakenReissueOrCap(reply, payload);
      }
      if (err instanceof DuplicateIdentityError) {
        reply.code(409);
        return { error: 'already_joined' };
      }
      if ((err as { code?: string; constraint?: string }).code === '23505'
        && (err as { constraint?: string }).constraint === 'participants_recovery_selector_uniq') {
        return credentialRetryReissueOrCap(reply, payload, 'recovery_selector_taken');
      }
      throw err;
    }
  });

  const unreadFor = async (request: { auth?: MemberAuth }, initiativeId: string, participantId: string) =>
    unreadCountsFor(app.db, initiativeId, participantId, {
      isLead: await isLead(app.db, request.auth, initiativeId),
      isMainOrganizer: request.auth?.role === 'organizer',
      readsVerified: await canReadVerified(app.db, app.keyManager, request.auth, initiativeId),
    });

  app.post<{ Body: { selector: string; signIn: string } }>(
    '/auth/participant/recover/begin',
    {
      schema: {
        body: {
          type: 'object',
          required: ['selector', 'signIn'],
          additionalProperties: false,
          properties: {
            selector: { type: 'string', pattern: RECOVERY_SELECTOR_PATTERN },
            signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
          },
        },
      },
      preHandler: [recoverIpRateLimit, recoverSelectorRateLimit],
    },
    async (request, reply) => {
      const live = await findRecoveryKeysBySelector(app.db, request.body.selector);
      const usable = live?.passwordSalt && live.privateKeyByRecovery ? live : null;
      const ok = await verifyPasswordOrDummy(usable?.verifierHash ?? null, request.body.signIn);
      if (!usable || !ok) {
        reply.code(401);
        return { error: 'invalid_code' };
      }
      return { salt: usable.passwordSalt, privateKeyByRecovery: usable.privateKeyByRecovery };
    },
  );

  app.post<{
    Body: {
      selector?: string;
      signIn?: string;
      newPassword?: { signIn: string; privateKeyByPassword: string };
      newRecovery?: { selector: string; signIn: string; privateKeyByRecovery: string };
    };
  }>(
    '/auth/participant/recover',
    {
      schema: {
        body: {
          type: 'object',
          required: [],
          additionalProperties: false,
          properties: {
            selector: { type: 'string', pattern: RECOVERY_SELECTOR_PATTERN },
            signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
            newPassword: {
              type: 'object',
              required: ['signIn', 'privateKeyByPassword'],
              additionalProperties: false,
              properties: {
                signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
                privateKeyByPassword: { type: 'string', pattern: LOCKED_KEY_PATTERN },
              },
            },
            newRecovery: memberKeysSchema.properties.recovery,
          },
        },
      },
      preHandler: [recoverIpRateLimit, recoverSelectorRateLimit],
    },
    async (request, reply) => {
      const { selector, signIn, newPassword, newRecovery } = request.body;
      if (!selector || !signIn || !newPassword || !newRecovery) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const live = await findRecoveryKeysBySelector(app.db, selector);
      const ok = await verifyPasswordOrDummy(live?.passwordSalt ? live.verifierHash : null, signIn);
      if (!live || !ok) {
        const done = await findRedeemedBySpentSelector(app.db, selector, SPENT_CODE_BACKSTOP_MS);
        const spentOk = await verifyPasswordOrDummy(done?.spentVerifierHash ?? null, signIn);
        const sameOutcome = done !== null && done.recoverySelector === newRecovery.selector
          && (await verifyPasswordOrDummy(done.passwordHash, newPassword.signIn));
        if (done && spentOk && sameOutcome) {
          return { initiativeId: done.initiativeId, username: await readUsernameForRecovery(app.db, done.participantId, app.keyManager) };
        }
        reply.code(401);
        return { error: 'invalid_code' };
      }
      if (await recoverySelectorTaken(app.db, newRecovery.selector)) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const passwordHash = await hashSignIn(newPassword.signIn);
      const nextVerifierHash = await hashSignIn(newRecovery.signIn);
      const redeemed = await withSubjectRevocationLock(app.db, 'participant', live.participantId, async (client) => {
        const wrote = await redeemRecoveryCodeKeepingKeys(client, live.participantId, {
          presentedSelector: selector,
          passwordHash,
          privateKeyByPassword: newPassword.privateKeyByPassword,
          nextSelector: newRecovery.selector,
          nextVerifierHash,
          privateKeyByRecovery: newRecovery.privateKeyByRecovery,
        });
        if (!wrote) return false;
        await forgetRecoveryRequestsForSubject(client, { participantId: live.participantId });
        await revokeAllForSubject(client, 'participant', live.participantId);
        return true;
      });
      if (!redeemed) {
        reply.code(401);
        return { error: 'invalid_code' };
      }
      await publishDisconnectSubject(app.redis, live.participantId).catch((err: unknown) => {
        app.log.warn({ err }, 'recovery completed but disconnecting live sockets failed');
      });
      return { initiativeId: live.initiativeId, username: await readUsernameForRecovery(app.db, live.participantId, app.keyManager) };
    },
  );

  app.post<{ Body: { initiativeId: string; username?: string; usernameHash?: string } }>(
    '/auth/participant/recover/contact',
    {
      schema: {
        body: {
          type: 'object',
          required: ['initiativeId'],
          additionalProperties: false,
          properties: {
            initiativeId: { type: 'string', minLength: 1, maxLength: 32 },
            username: { type: 'string', minLength: 1, maxLength: 32 },
            usernameHash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
          },
        },
      },
      preHandler: [recoverIpRateLimit],
    },
    async (request, reply) => {
      const nameKey = nameKeyFrom({
        ...(request.body.username !== undefined ? { username: request.body.username.trim() } : {}),
        ...(request.body.usernameHash !== undefined ? { usernameHash: request.body.usernameHash } : {}),
      });
      if (!nameKey) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      reply.code(202);
      const initiativeId = request.body.initiativeId.trim().toLowerCase();
      const found = await findParticipantForContactReset(app.db, initiativeId, nameKey, app.keyManager);
      if (!found) return { accepted: true };

      if (
        !(await consumeToken(
          app.redis,
          `ratelimit:recover-contact:participant:${found.participantId}`,
          RECOVERY_LINK_SUBJECT_LIMITS,
        ))
      ) {
        return { accepted: true };
      }

      const live = await findLiveRecoveryRequest(app.db, { participantId: found.participantId });
      if (live) {
        await enqueueRecoveryLink(app.notificationQueue, live.selector);
        return { accepted: true };
      }

      const token = generateRecoveryRequestToken();
      await createRecoveryRequest(app.db, {
        initiativeId,
        subject: { participantId: found.participantId },
        token,
      });
      await enqueueRecoveryLink(app.notificationQueue, token.selector);
      return { accepted: true };
    },
  );

  app.post<{ Body: { token: string } }>(
    '/auth/participant/recover/link/begin',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token'],
          additionalProperties: false,
          properties: { token: { type: 'string', minLength: 8, maxLength: 128 } },
        },
      },
      preHandler: [recoverIpRateLimit],
    },
    async (request, reply) => {
      const parsed = parseRecoveryRequestToken(request.body.token);
      const found = parsed ? await findRecoveryRequest(app.db, parsed.selector) : null;
      const ok = await verifyRecoveryRequest(found, parsed?.verifier ?? '');
      const salt = parsed && found && ok && found.participantId ? await resetSaltFor(found.initiativeId, found.participantId) : null;
      if (!salt) {
        reply.code(401);
        return { error: 'invalid_token' };
      }
      return { salt };
    },
  );

  app.post<{ Body: { token: string; credential?: MemberKeys } }>(
    '/auth/participant/recover/link',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token'],
          additionalProperties: false,
          properties: {
            token: { type: 'string', minLength: 8, maxLength: 128 },
            credential: memberKeysSchema,
          },
        },
      },
      preHandler: [recoverIpRateLimit],
    },
    async (request, reply) => {
      const parsed = parseRecoveryRequestToken(request.body.token);
      const found = parsed ? await findRecoveryRequest(app.db, parsed.selector) : null;
      const ok = await verifyRecoveryRequest(found, parsed?.verifier ?? '');
      if (!parsed || !found || !ok || !found.participantId) {
        reply.code(401);
        return { error: 'invalid_token' };
      }
      const participantId = found.participantId;
      const provedGeneration = found.authGeneration;
      const { credential } = request.body;
      if (!credential) {
        reply.code(409);
        return { error: 'update_required' };
      }
      if (credential.salt !== (await resetSaltFor(found.initiativeId, participantId))) {
        reply.code(409);
        return { error: 'stale_salt' };
      }
      if (await recoverySelectorTaken(app.db, credential.recovery.selector)) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const keys = {
        passwordHash: await hashSignIn(credential.signIn),
        salt: credential.salt,
        publicKey: credential.publicKey,
        privateKeyByPassword: credential.privateKeyByPassword,
        selector: credential.recovery.selector,
        verifierHash: await hashSignIn(credential.recovery.signIn),
        privateKeyByRecovery: credential.recovery.privateKeyByRecovery,
      };
      const done = await withSubjectRevocationLock(app.db, 'participant', participantId, async (client) => {
        if (!(await consumeRecoveryRequest(client, parsed.selector, provedGeneration))) return false;
        if (!(await resetPasswordWithNewKeys(client, participantId, keys, provedGeneration))) return false;
        await forgetRecoveryRequestsForSubject(client, { participantId });
        await revokeAllForSubject(client, 'participant', participantId);
        return true;
      });
      if (!done) {
        reply.code(401);
        return { error: 'invalid_token' };
      }
      await publishDisconnectSubject(app.redis, participantId).catch((err: unknown) => {
        app.log.warn({ err }, 'recovery completed but disconnecting live sockets failed');
      });
      return { initiativeId: found.initiativeId, username: await readUsernameForRecovery(app.db, participantId, app.keyManager) };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/me/keys',
    { preHandler: [requireAuth(config)] },
    async (request, reply) => {
      const participantId = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!participantId || request.auth!.role !== 'participant') {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const keys = await findMemberKeysById(app.db, participantId);
      if (!keys?.passwordSalt || !keys.publicKey || !keys.privateKeyByPassword) {
        reply.code(404);
        return { error: 'no_keys' };
      }
      return keys;
    },
  );

  app.post<{ Params: { id: string }; Body: { signIn?: unknown; recovery?: unknown } | undefined }>(
    '/initiatives/:id/recovery-code',
    { preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const participantId = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const body = request.body;
      if (body && (body.signIn !== undefined || body.recovery !== undefined)) {
        const recovery = body.recovery as { selector?: unknown; signIn?: unknown; privateKeyByRecovery?: unknown } | undefined;
        const valid = typeof body.signIn === 'string' && new RegExp(SIGN_IN_PATTERN).test(body.signIn)
          && typeof recovery?.selector === 'string' && new RegExp(RECOVERY_SELECTOR_PATTERN).test(recovery.selector)
          && typeof recovery.signIn === 'string' && new RegExp(SIGN_IN_PATTERN).test(recovery.signIn)
          && typeof recovery.privateKeyByRecovery === 'string' && new RegExp(LOCKED_KEY_PATTERN).test(recovery.privateKeyByRecovery);
        if (!valid) {
          reply.code(400);
          return { error: 'invalid_request' };
        }
        if (request.auth!.role !== 'participant') {
          reply.code(409);
          return { error: 'not_on_new_scheme' };
        }
        const credential = await findParticipantCredentialById(app.db, participantId);
        if (!credential?.passwordSalt) {
          reply.code(409);
          return { error: 'not_on_new_scheme' };
        }
        const proved = await verifyPasswordOrDummy(credential.passwordHash, body.signIn as string);
        if (!proved) {
          reply.code(403);
          return { error: 'password_incorrect' };
        }
        const code = recovery as { selector: string; signIn: string; privateKeyByRecovery: string };
        if (await recoverySelectorTaken(app.db, code.selector)) {
          reply.code(409);
          return { error: 'recovery_selector_taken' };
        }
        const verifierHash = await hashSignIn(code.signIn);
        const subjectId = request.auth!.subjectId!;
        const wrote = await withSubjectRevocationLock(app.db, 'participant', subjectId, async (client) => {
          if (!(await sessionStillCurrent(client, 'participant', subjectId, request.auth!.gen))) return false;
          return setRecoveryCodeWithKey(client, participantId, { selector: code.selector, verifierHash, privateKeyByRecovery: code.privateKeyByRecovery }, request.auth!.gen);
        });
        if (!wrote) {
          reply.code(401);
          return { error: 'invalid_access_token' };
        }
        return { ok: true };
      }
      reply.code(409);
      return { error: 'update_required' };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/recovery-code/acknowledge',
    { preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const participantId = await memberParticipantId(app.db, request.auth, request.params.id);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      await acknowledgeRecoveryCode(app.db, participantId);
      return { acknowledged: true };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/leads',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const participantId = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const leads = await findLeadNames(app.db, initiativeId, app.keyManager);
      return { names: leads.flatMap((l) => (l.username !== null ? [l.username] : [])), leads };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/identity-notice/dismiss',
    { preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const participantId = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      return { dismissedAt: await dismissIdentityNotice(app.db, participantId) };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/read-markers',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const participantId = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const [markers, unread] = await Promise.all([
        readMarkersFor(app.db, participantId),
        unreadFor(request, initiativeId, participantId),
      ]);
      return { ...markers, unread };
    },
  );

  app.post<{ Params: { id: string }; Body: Partial<Record<ReadChannel, string>> }>(
    '/initiatives/:id/read-markers',
    { schema: readMarkersSchema, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const participantId = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!participantId) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const markers = await advanceReadMarkers(app.db, participantId, request.body);
      const unread = await unreadFor(request, initiativeId, participantId);
      return { ...markers, unread };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/participants',
    { preHandler: [requireAuth(config), rosterReadRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'organizer_only' };
      }

      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }

      const visibleAsOf = rosterVisibleAsOf(config.rosterVisibilityWindowMs);
      const [page, summary] = await Promise.all([
        findParticipantsForOrganizer(app.db, initiativeId, app.keyManager, {
          limit: PARTICIPANTS_PAGE_SIZE,
          cursor: null,
          visibleAsOf,
        }),
        summarizeParticipants(app.db, initiativeId, visibleAsOf),
      ]);

      const snap = (await countsAreSplit(app.db, app.redis, initiativeId, initiative.codeIsEnough))
        ? await countSnapshot(app.db, app.redis, initiativeId)
        : null;
      return {
        participants: page.participants,
        summary: snap
          ? { ...summary, totalParticipants: snap.members.all, checkedInCount: snap.checkins.all, split: { members: snap.members, checkins: snap.checkins } }
          : { ...summary, split: null },
        pagination: { hasMore: page.hasMore, cursor: page.cursor },
      };
    },
  );

  app.get<{ Params: { id: string }; Querystring: { cursor?: string; limit?: number } }>(
    '/initiatives/:id/participants/page',
    {
      preHandler: [requireAuth(config), rosterReadRateLimit],
      schema: {
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: PARTICIPANTS_MAX_PAGE_SIZE },
            cursor: { type: 'string', maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'organizer_only' };
      }

      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }

      const page = await findParticipantsForOrganizer(app.db, initiativeId, app.keyManager, {
        limit: request.query.limit ?? PARTICIPANTS_PAGE_SIZE,
        cursor: request.query.cursor ?? null,
        visibleAsOf: rosterVisibleAsOf(config.rosterVisibilityWindowMs),
      });
      return { participants: page.participants, pagination: { hasMore: page.hasMore, cursor: page.cursor } };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/members',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!request.auth || request.auth.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'members_only' };
      }

      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }

      const visibleAsOf = rosterVisibleAsOf(config.rosterVisibilityWindowMs);
      const viewerParticipantId = await memberParticipantId(app.db, request.auth, initiativeId);
      const [page, total] = await Promise.all([
        findMembersForWall(app.db, initiativeId, app.keyManager, {
          limit: MEMBERS_WALL_PAGE_SIZE,
          cursor: null,
          visibleAsOf,
          viewerParticipantId,
        }),
        countParticipants(app.db, initiativeId, visibleAsOf),
      ]);
      const snap = (await countsAreSplit(app.db, app.redis, initiativeId, initiative.codeIsEnough))
        ? await countSnapshot(app.db, app.redis, initiativeId)
        : null;
      return {
        members: page.members,
        total: snap ? snap.members.all : total,
        split: snap ? snap.members : null,
        pagination: { hasMore: page.hasMore, cursor: page.cursor },
      };
    },
  );

  app.get<{ Params: { id: string }; Querystring: { cursor?: string; limit?: number } }>(
    '/initiatives/:id/members/page',
    {
      preHandler: requireAuth(config),
      schema: {
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: MEMBERS_WALL_MAX_PAGE_SIZE },
            cursor: { type: 'string', maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!request.auth || request.auth.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'members_only' };
      }

      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }

      const page = await findMembersForWall(app.db, initiativeId, app.keyManager, {
        limit: request.query.limit ?? MEMBERS_WALL_PAGE_SIZE,
        cursor: request.query.cursor ?? null,
        visibleAsOf: rosterVisibleAsOf(config.rosterVisibilityWindowMs),
        viewerParticipantId: await memberParticipantId(app.db, request.auth, initiativeId),
      });
      return { members: page.members, pagination: { hasMore: page.hasMore, cursor: page.cursor } };
    },
  );

  app.get('/participants/me', { preHandler: requireAuth(config) }, async (request, reply) => {
    const initiativeId = request.auth?.initiativeId;
    const participantId = initiativeId ? await memberParticipantId(app.db, request.auth, initiativeId) : null;
    if (!initiativeId || participantId === null) {
      reply.code(403);
      return { error: 'participant_only' };
    }

    const self = await findParticipantSelf(app.db, participantId, app.keyManager);
    if (!self) {
      reply.code(404);
      return { error: 'participant_not_found' };
    }
    const { acceptedPolicyVersion, ...rest } = self;
    const accepted = request.auth?.role === 'organizer'
      ? await acceptedOrganizerPolicyVersion(app.db, request.auth.subjectId, app.keyManager)
      : acceptedPolicyVersion;
    return {
      ...rest,
      policy: {
        current: config.policyVersion,
        accepted,
        mustAccept: accepted !== config.policyVersion,
      },
    };
  });

  app.post<{
    Body: { acceptedPolicyVersion?: string; acceptedPolicyTextSha256?: string; acceptedPolicyLanguage?: string };
  }>(
    '/participants/me/accept-policy',
    { schema: acceptPolicySchema, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const initiativeId = request.auth?.initiativeId;
      const participantId = initiativeId ? await memberParticipantId(app.db, request.auth, initiativeId) : null;
      if (!initiativeId || participantId === null) {
        reply.code(403);
        return { error: 'participant_only' };
      }
      const claim = {
        acceptedPolicyVersion: request.body?.acceptedPolicyVersion,
        acceptedPolicyTextSha256: request.body?.acceptedPolicyTextSha256,
        acceptedPolicyLanguage: request.body?.acceptedPolicyLanguage,
      };
      const incomplete = policyAssentIncomplete(config, claim);
      if (incomplete) {
        reply.code(400);
        return incomplete;
      }
      const mismatch = policyAssentMismatch(config, claim);
      if (mismatch) {
        reply.code(409);
        return mismatch;
      }
      const language = policyAssentLanguage(claim);
      const textSha256 = config.policyTexts[language]!;
      const { changed } = request.auth?.role === 'organizer'
        ? await recordOrganizerPolicyAcceptance(
            app.db,
            request.auth.subjectId,
            config.policyVersion,
            textSha256,
            language,
            app.keyManager,
          )
        : await recordPolicyAcceptance(
            app.db,
            participantId,
            config.policyVersion,
            textSha256,
            language,
            app.keyManager,
          );
      return { acceptedPolicyVersion: config.policyVersion, changed };
    },
  );

  app.patch<{ Body: NotifyPreferenceBody }>(
    '/participants/me/notify-preference',
    { schema: notifyPreferenceSchema, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      if (request.auth?.role !== 'participant') {
        reply.code(403);
        return { error: 'participant_only' };
      }

      const { notifyEmail, notifyEmailDigests, notifyPhone, notifyLang, signIn } = request.body;
      if (typeof notifyPhone === 'string' && !config.smsNotificationsEnabled) {
        reply.code(400);
        return { error: 'sms_unavailable' };
      }
      const { initiativeId, subjectId: participantId } = request.auth;

      const changingContact = notifyEmail !== undefined || notifyPhone !== undefined;
      if (changingContact) {
        if (!signIn) {
          reply.code(400);
          return { error: 'password_required' };
        }
        const credential = await findParticipantCredentialById(app.db, participantId!);
        const checked = credential?.passwordSalt != null ? credential.passwordHash : null;
        const proved = await verifyPasswordOrDummy(checked, signIn);
        if (!proved) {
          reply.code(403);
          return { error: 'password_incorrect' };
        }
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }

      const wrapContact = async (value: string | null | undefined): Promise<Buffer | null | undefined> =>
        value === undefined ? undefined : value ? app.keyManager.wrapDek(initiative.contactDekRef, value) : null;
      const [emailEnc, phoneEnc] = await Promise.all([wrapContact(notifyEmail), wrapContact(notifyPhone)]);

      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (changingContact
          && !(await sessionStillCurrentLocked(client, 'participant', participantId!, request.auth!.gen))) {
          return null;
        }
        const saved = await updateNotifyPreference(client, initiativeId, participantId, {
          emailEnc,
          emailDigests: notifyEmailDigests,
          phoneEnc,
          lang: notifyLang,
        });
        if (changingContact) await forgetRecoveryRequestsForSubject(client, { participantId });
        return saved;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === null) {
        reply.code(401);
        return { error: 'invalid_access_token' };
      }
      return outcome;
    },
  );

  const coOrgSchema = {
    body: { type: 'object', required: ['handle'], additionalProperties: false, properties: { handle: { type: 'string', minLength: 1, maxLength: 32 } } },
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  } as const;

  app.post<{ Body: { handle: string }; Params: { id: string } }>(
    '/initiatives/:id/co-organizers',
    { schema: coOrgSchema, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'main_organizer_only' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await organizerCredentialStillLive(client, request.auth, initiativeId))) return 'superseded' as const;
        const { rows: invitee } = await client.query<{ confirmed: boolean }>(
          'select confirmed from participants where initiative_id = $1 and handle = $2',
          [initiativeId, request.body.handle],
        );
        if (invitee[0] && !invitee[0].confirmed) return 'not_confirmed' as const;
        return inviteCoOrganizer(client, initiativeId, request.body.handle);
      });
      if (outcome === 'superseded') {
        reply.code(403);
        return { error: 'session_superseded' };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'not_confirmed') {
        reply.code(409);
        return { error: 'invitee_not_confirmed' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      return { handle: request.body.handle, state: 'pending' };
    },
  );

  async function tidyEndorsements(
    request: { log: { error: (obj: unknown, msg: string) => void } },
    initiativeId: string,
    participantId: string,
  ): Promise<void> {
    try {
      for (const postId of await clearEndorsementsByAuthor(app.db, participantId, app.keyManager)) {
        await publishRealtimeEvent(
          app.redis,
          initiativeId,
          { type: 'post_organizer_agreement_updated', postId, organizerAgreed: false },
          'all',
        );
      }
    } catch (err) {
      request.log.error(
        { err },
        'co-organizer role change: endorsement cleanup or its broadcast failed (cosmetic — the read path suppresses the stamp for a lead anyway)',
      );
    }
  }

  async function tellOrganizerAboutSeatRequest(
    request: { log: { warn: (obj: object, msg: string) => void } },
    initiativeId: string,
    stage: SeatRequestStage,
    eligibleAt: Date | null,
  ): Promise<void> {
    await enqueueSeatRequestNotice(app.notificationQueue, { initiativeId, stage, eligibleAt }).catch((err: unknown) =>
      request.log.warn({ err }, 'organizer seat notice could not be queued'),
    );
  }

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-reissue',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      const reclaimable = me !== null && (await reclaimableByParticipant(app.db, initiativeId, me));
      const lead = await isLead(app.db, request.auth, initiativeId);
      if (!lead) {
        if (!reclaimable) {
          reply.code(403);
          return { error: 'leads_only' };
        }
        return { coOrganizerCount: 0, windowDays: REISSUE_WINDOW_DAYS, reclaimable: true, request: null };
      }
      const live = await findLiveReissue(app.db, initiativeId);
      const coOrganizerId = await acceptedCoOrganizerId(app.db, request.auth, initiativeId);
      return {
        coOrganizerCount: await countAcceptedCoOrganizers(app.db, initiativeId),
        windowDays: REISSUE_WINDOW_DAYS,
        reclaimable,
        request: live
          ? {
              status: live.status,
              requestedBy: await displayNameForParticipant(app.db, live.requestedByParticipantId, app.keyManager),
              approvedBy: live.approvedByParticipantId
                ? await displayNameForParticipant(app.db, live.approvedByParticipantId, app.keyManager)
                : null,
              requestedByName: await sealedNameForParticipant(app.db, live.requestedByParticipantId, app.keyManager),
              approvedByName: live.approvedByParticipantId
                ? await sealedNameForParticipant(app.db, live.approvedByParticipantId, app.keyManager)
                : null,
              eligibleAt: live.eligibleAt ? live.eligibleAt.toISOString() : null,
              frozen: live.frozenAt !== null,
              createdAt: live.createdAt.toISOString(),
              mine: me !== null && me === live.requestedByParticipantId,
              canApprove:
                coOrganizerId !== null
                && coOrganizerId !== live.requestedByParticipantId
                && live.status === 'requested',
            }
          : null,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-reissue',
    { preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const me = await acceptedCoOrganizerId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'co_organizers_only' };
      }
      const outcome = await requestReissue(app.db, initiativeId, me, request.auth!.gen);
      if (!outcome.ok) {
        reply.code(409);
        return { error: outcome.reason };
      }
      await tellOrganizerAboutSeatRequest(request, initiativeId, 'requested', null);
      reply.code(201);
      return { status: outcome.reissue.status };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-reissue/approve',
    { preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const me = await acceptedCoOrganizerId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'co_organizers_only' };
      }
      const outcome = await approveReissue(app.db, initiativeId, me, request.auth!.gen);
      if (!outcome.ok) {
        reply.code(409);
        return { error: outcome.reason };
      }
      await tellOrganizerAboutSeatRequest(request, initiativeId, 'approved', outcome.reissue.eligibleAt);
      return {
        status: outcome.reissue.status,
        eligibleAt: outcome.reissue.eligibleAt ? outcome.reissue.eligibleAt.toISOString() : null,
      };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-reissue/cancel',
    { preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'leads_only' };
      }
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!(await cancelReissue(app.db, initiativeId, me))) {
        reply.code(409);
        return { error: 'nothing_pending' };
      }
      return { cancelled: true };
    },
  );

  app.post<{ Params: { id: string }; Body: { organizerCredential?: OrganizerKeys } | undefined }>(
    '/initiatives/:id/organizer-reissue/claim',
    { schema: {
      body: {
        type: ['object', 'null'],
        additionalProperties: false,
        properties: { organizerCredential: organizerKeysSchema },
      },
    }, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const me = await acceptedCoOrganizerId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'co_organizers_only' };
      }
      const organizerCredential = request.body?.organizerCredential;
      if (!organizerCredential) {
        reply.code(409);
        return { error: 'update_required' };
      }
      if (await organizerRecoverySelectorTaken(app.db, organizerCredential.recovery.selector)) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const outcome = await transferOrganizerToClaimant(app.db, initiativeId, me, request.auth!.gen, organizerCredential);
      if (!outcome.ok) {
        reply.code(409);
        return { error: outcome.reason };
      }
      try {
        await revokeSubjectAccessTokens(app.redis, outcome.result.retiredCredentialId);
      } catch (err) {
        app.log.error(
          { err },
          'an organizer transfer committed but the access-token denylist write failed; the retired key keeps its access for up to its token TTL',
        );
      }
      return { organizerKey: outcome.result.organizerKey, recoveryCode: outcome.result.recoveryCode };
    },
  );

  app.post<{ Params: { id: string }; Body: { organizerCredential?: OrganizerKeys } | undefined }>(
    '/initiatives/:id/organizer-reissue/reclaim',
    { schema: {
      body: {
        type: ['object', 'null'],
        additionalProperties: false,
        properties: { organizerCredential: organizerKeysSchema },
      },
    }, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      const organizerCredential = request.body?.organizerCredential;
      if (!organizerCredential) {
        reply.code(409);
        return { error: 'update_required' };
      }
      if (await organizerRecoverySelectorTaken(app.db, organizerCredential.recovery.selector)) {
        reply.code(409);
        return { error: 'recovery_selector_taken' };
      }
      const outcome = await remintOrganizerKeyForClaimant(app.db, initiativeId, me, request.auth!.gen, organizerCredential);
      if (!outcome.ok) {
        reply.code(409);
        return { error: outcome.reason };
      }
      return { organizerKey: outcome.result.organizerKey, recoveryCode: outcome.result.recoveryCode };
    },
  );

  app.post<{ Body: { handle: string }; Params: { id: string } }>(
    '/initiatives/:id/co-organizers/revoke',
    { schema: coOrgSchema, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'main_organizer_only' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await organizerCredentialStillLive(client, request.auth, initiativeId))) return 'superseded' as const;
        const revoked = await revokeCoOrganizer(client, initiativeId, request.body.handle);
        if (revoked) await endVerifiedMark(client, app.keyManager, revoked);
        return revoked;
      });
      if (outcome === 'superseded') {
        reply.code(403);
        return { error: 'session_superseded' };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'participant_not_found' };
      }
      await tidyEndorsements(request, initiativeId, outcome);
      try {
        await publishDisconnectSubject(app.redis, outcome);
      } catch (err) {
        app.log.warn({ err }, 'co-organizer revoked but disconnecting their sockets failed');
      }
      return { handle: request.body.handle, state: 'none' };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/co-organizers/outcomes',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'main_organizer_only' };
      }
      return { outcomes: await pendingCoOrganizerOutcomes(app.db, initiativeId, app.keyManager) };
    },
  );

  app.post<{ Body: { handle: string }; Params: { id: string } }>(
    '/initiatives/:id/co-organizers/ack',
    { schema: coOrgSchema, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'main_organizer_only' };
      }
      await ackCoOrganizerOutcome(app.db, initiativeId, request.body.handle);
      return { acknowledged: true };
    },
  );

  app.post<{ Body: { accept: boolean } }>(
    '/participants/me/co-organizer',
    {
      schema: { body: { type: 'object', required: ['accept'], additionalProperties: false, properties: { accept: { type: 'boolean' } } } },
      preHandler: [requireAuth(config), selfWriteRateLimit],
    },
    async (request, reply) => {
      if (request.auth?.role !== 'participant') {
        reply.code(403);
        return { error: 'participant_only' };
      }
      const { subjectId, initiativeId } = request.auth;
      const accept = request.body.accept;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        answerCoOrganizerInvite(client, subjectId, accept, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome) {
        reply.code(409);
        return { error: 'no_pending_invitation' };
      }
      if (accept) await tidyEndorsements(request, initiativeId, subjectId);
      return { state: accept ? 'accepted' : 'declined' };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/me/username-sealed',
    { preHandler: [requireAuth(config)] },
    async (request, reply) => {
      const me = await memberParticipantId(app.db, request.auth, request.params.id);
      const mine = me ? await readSealedUsername(app.db, me, app.keyManager) : null;
      if (!mine) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      return mine;
    },
  );

  app.put<{ Params: { id: string }; Body: { sealed?: string; self?: string; hash: string } }>(
    '/initiatives/:id/me/username-sealed',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['hash'],
          properties: {
            sealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_USERNAME_MAX },
            self: { type: 'string', pattern: SELF_SEALED_USERNAME },
            hash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
          },
        },
      },
      preHandler: [requireAuth(config), selfWriteRateLimit],
    },
    async (request, reply) => {
      if (request.body.sealed === undefined && request.body.self === undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const initiativeId = request.params.id;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'not_a_member' };
      }
      if (await sealedUnderOldKey(app.db, initiativeId, 'all', [request.body.sealed])) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      const copies = { sealed: request.body.sealed, self: request.body.self };
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) => writeSealedUsername(client, me, copies, request.body.hash, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'no_username') {
        reply.code(409);
        return { error: 'no_username' };
      }
      if (outcome === 'name_changed') {
        reply.code(409);
        return { error: 'name_changed' };
      }
      reply.code(204);
      return null;
    },
  );

  app.patch<{ Body: { username: string } }>(
    '/participants/me/username',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            username: { type: 'string', maxLength: 64 },
            usernameHash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
            usernameSelf: { type: 'string', pattern: SELF_SEALED_USERNAME },
          },
        },
      },
      preHandler: [requireAuth(config), selfWriteRateLimit],
    },
    async (request, reply) => {
      if (request.auth?.role !== 'participant') {
        reply.code(403);
        return { error: 'participant_only' };
      }
      const { subjectId, initiativeId } = request.auth;
      const newName = nameKeyFrom(request.body as { username?: string; usernameHash?: string });
      if (!newName) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const selfCopy = (request.body as { usernameSelf?: string }).usernameSelf ?? null;
      if (selfCopy === null) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const blocked = await memberWriteRefusal(app.db, request.auth, initiativeId);
      if (blocked) {
        reply.code(403);
        return { error: blocked };
      }
      try {
        const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
          const stillAllowed = await memberWriteRefusal(client, request.auth, initiativeId);
          if (stillAllowed) return { refused: stillAllowed } as const;
          return updateParticipantUsername(client, subjectId, newName, app.keyManager, selfCopy);
        });
        if (outcome === 'frozen') {
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        if (outcome && typeof outcome === 'object' && 'refused' in outcome) {
          reply.code(403);
          return { error: outcome.refused };
        }
      } catch (err) {
        if (err instanceof UsernameTakenError) {
          reply.code(409);
          return { error: 'username_taken' };
        }
        throw err;
      }
      return { username: null };
    },
  );

  app.patch<{ Body: AvatarBody }>(
    '/participants/me/avatar',
    { schema: avatarSchema, preHandler: [requireAuth(config), selfWriteRateLimit] },
    async (request, reply) => {
      if (request.auth?.role !== 'participant') {
        reply.code(403);
        return { error: 'participant_only' };
      }
      const { subjectId, initiativeId } = request.auth;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        setParticipantAvatar(client, subjectId, request.body.avatar, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      await recordAppearancePick(app.db, 'avatar', request.body.avatar).catch(() => undefined);
      return { avatar: request.body.avatar };
    },
  );

  app.post('/participants/me/co-organizer/ack-revoked', { preHandler: [requireAuth(config), selfWriteRateLimit] }, async (request, reply) => {
    if (request.auth?.role !== 'participant') {
      reply.code(403);
      return { error: 'participant_only' };
    }
    await ackCoOrganizerRevoked(app.db, request.auth.subjectId);
    return { acknowledged: true };
  });

  app.patch<{ Body: { emblem: string } }>(
    '/participants/me/emblem',
    {
      schema: {
        body: {
          type: 'object',
          required: ['emblem'],
          additionalProperties: false,
          properties: { emblem: { type: 'string', maxLength: 32 } },
        },
      },
      preHandler: [requireAuth(config), selfWriteRateLimit],
    },
    async (request, reply) => {
      if (request.auth?.role !== 'participant') {
        reply.code(403);
        return { error: 'participant_only' };
      }
      const { emblem } = request.body;
      if (!isValidEmblem(emblem)) {
        reply.code(400);
        return { error: 'invalid_emblem' };
      }
      const { subjectId, initiativeId } = request.auth;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        setCoOrganizerEmblem(client, subjectId, emblem, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome) {
        reply.code(403);
        return { error: 'co_organizers_only' };
      }
      await recordAppearancePick(app.db, 'emblem', emblem).catch(() => undefined);
      return { emblem };
    },
  );

  app.delete('/participants/me', { preHandler: [requireAuth(config), leaveRateLimit] }, async (request, reply) => {
    if (request.auth?.role !== 'participant') {
      reply.code(403);
      return { error: 'participant_only' };
    }
    const { initiativeId, subjectId: participantId } = request.auth;

    if (await isInitiativeFrozen(app.db, initiativeId)) {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }

    let impact;
    try {
      impact = await leaveInitiative(app.db, participantId, app.keyManager);
    } catch (err) {
      if (err instanceof InitiativeFrozenError) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (err instanceof OrganizerCannotLeaveError) {
        reply.code(403);
        return { error: 'organizer_cannot_leave' };
      }
      throw err;
    }
    clearParticipantRefreshCookie(reply, config);
    await afterLeave(app, initiativeId, participantId, impact);

    reply.code(204);
  });
}

export async function afterLeave(
  app: FastifyInstance,
  initiativeId: string,
  participantId: string,
  impact: LeaveImpact,
): Promise<void> {
  const bestEffort = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn();
    } catch (err) {
      app.log.warn({ err }, `participant left but a post-deletion side effect failed: ${label}`);
    }
  };
  await bestEffort('revoke access token', () => revokeSubjectAccessTokens(app.redis, participantId));
  await bestEffort('disconnect sockets', () => publishDisconnectSubject(app.redis, participantId));
  await bestEffort('broadcast leave', () => broadcastLeaveEffects(app, initiativeId, impact));
}
