// The web server's routes for a group: its public preview and members' summary, the Data tab, the
// organizers' settings, the join blocklist, strikes, meetings, union pledges, structure tests, and
// creating and closing a group.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { policyAssentIncomplete, policyAssentMismatch } from '../lib/policyAssent.js';
import { POLICY_LANGUAGE_DEFAULT, isPolicyInEffect } from '../config.js';
import type { Config } from '../config.js';
import { optionalAuth, requireAuth } from '../auth/authenticate.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { verifyOrganizerKey } from '../auth/organizerCredentials.js';
import { SIGN_IN_PATTERN } from '../auth/e2eeCredential.js';
import { USERNAME_HASH_PATTERN, type NameKey } from '../participants/username.js';
import { SELF_SEALED_USERNAME } from '../posts/sealedText.js';
import { PLAIN_FORM_REFUSED, plainFormRefused } from '../history/plainRefusal.js';
import { sessionStillCurrentLocked } from '../auth/session.js';
import { forgetRecoveryRequestsForSubject } from '../auth/recoveryRequests.js';
import { isLead, isMainOrganizer, leadWriteRefusal } from '../auth/lead.js';
import { canReadVerified, verifiedChatStanding } from '../auth/verified.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { LOCALES, type Locale } from '../i18n/locale.js';
import { DRAFT_LIMITS, ORGANIZER_BROADCAST_LIMITS, PUBLIC_SUMMARY_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { clearCheckins, countCheckedIn, leadModerationContext, msUntilNextRosterMark } from '../participants/repository.js';
import { PARTICIPATION_PAGE, lastCompletedTest, pageParticipation, parseParticipationCursor, recordParticipation } from '../participation/repository.js';
import { countShiftsOutside, endStrikeShifts, strikeWindowOf, withdrawFromAllShifts } from '../strike/shifts.js';
import { finalTestTotals, MAX_TEST_ACTION, MAX_TEST_HORIZON_MS, publicTest, readMajorityTest, type MajorityTestState } from '../noShortcuts/majorityTest.js';
import { contentDekRef, countsFrom } from '../noShortcuts/common.js';
import { policyDescribesNoShortcuts } from '../noShortcuts/policy.js';
import { currentEpoch } from '../vouch/epoch.js';
import { enqueueCloseInitiative } from '../deletion/queue.js';
import { PAST_EVENT_GRACE_DAYS } from '../deletion/inactivityClock.js';
import { organizerCredentialStillLive } from '../auth/organizerCredentials.js';
import { findLiveHandoverOffer } from '../auth/organizerHandover.js';
import { isCheckinOpen } from '../checkin/window.js';
import { enqueueNotificationDigest } from '../notifications/queue.js';
import { publishRealtimeEvent } from '../realtime/publish.js';
import { createInitiativeDraft } from './draft.js';
import { codeJoinsLastHour, isBurst } from '../vouch/puzzle.js';
import { COUNT_KINDS, countsAreSplit, ownAdds, rawCountSnapshot, shownCounts, snapshotMark } from '../vouch/counts.js';
import { DOMAIN_PATTERN } from './validation.js';
import { INVITE_CODE_NOT_CURRENT, inviteEndingProperty, isCurrentCode, issueJoinTicket } from './inviteEnding.js';
import {
  addBlockedEmail,
  clearMeetingCommitments,
  clearStrikeCommitments,
  commitToMeeting,
  commitToStrike,
  countMeetingCommitments,
  countStrikeCommitments,
  endMeeting,
  endStrike,
  findInitiativeById,
  isInitiativeFrozen,
  listBlockedEmails,
  mutateUnlessInitiativeFrozen,
  pledgeSupport,
  recordCloseIntent,
  removeBlockedEmail,
  scheduleMeeting,
  scheduleStrike,
  SEALED_TEXT_REQUIRED,
  startUnionDrive,
  touchOrganizerActivity,
  type Initiative,
  updateEstimatedUnitSize,
  updateIndustry,
  updateInitiativeDescription,
  updateOrganizerAvatar,
  updateOrganizerEmblem,
  updateOrganizerUsername,
  withdrawFromMeeting,
  withdrawFromStrike,
  withdrawPledge,
  type VerificationMethod,
} from './repository.js';
import { getOrganizerNotifyPrefs, setOrganizerContact } from './organizerContacts.js';
import { findOrganizerSealedName, readJoiningSettings } from './repository.js';
import { isIndustry } from './industries.js';
import { isValidEmblem } from './emblems.js';
import { normalizeEmail } from '../auth/normalizeEmail.js';
import { computeIdentityDigest } from '../secrets/identityDigest.js';
import { insertPost, collapseClosedPollsForInitiative, type MeetingEvent, type StrikeEvent } from '../posts/repository.js';
import {
  FRANKING_VALUE,
  PLAIN_LIMITS,
  SEALED_DESCRIPTION_MAX,
  SEALED_DETAILS_MAX,
  SEALED_BLOCKLIST_LABEL_MAX,
  SEALED_REASON_MAX,
  SEALED_TEST_ACTION_MAX,
  SEALED_TEXT,
  KEY_NOT_NEWEST,
  sealedUnderOldKey,
} from '../posts/sealedText.js';
import { MAX_SENT_MENTIONS, SENT_MENTION_PATTERN, sentMentionHandles } from '../posts/mentions.js';
import { AVATAR_KEYS } from '../avatars.js';
import { recordAppearancePick } from '../admin/appearancePicks.js';
import { generateQrPngBase64 } from '../lib/qr.js';
import { buildDataInventory, buildKeyViewPage, getCategoryPage, DATA_PAGE_SIZE, DATA_MAX_PAGE_SIZE } from './dataInventory.js';
import { answerSeat, seatLink } from '../participants/answerLink.js';

const UNION_DRIVE_ANNOUNCEMENT =
  "Pledges for a union are open here. If you'd support forming a union, add your pledge in the Union tab. Only the total is ever shown, never who pledged.";

export const STRIKE_SCHEDULED_ANNOUNCEMENT =
  'A strike is scheduled. See the date and details on the strike card above, and commit to join if you can.';
export const MEETING_SCHEDULED_ANNOUNCEMENT =
  'A meeting is scheduled. See the date and details on the meeting card above, and RSVP if you can make it.';
export const MAJORITY_TEST_STARTED_ANNOUNCEMENT =
  "A structure test has started. See it above, and say privately whether you're in.";

const startTestSchema = {
  body: {
    type: 'object',
    required: ['date', 'targetPct'],
    additionalProperties: false,
    properties: {
      action: { type: 'string', minLength: 1, maxLength: MAX_TEST_ACTION },
      actionSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_TEST_ACTION_MAX },
      date: { type: 'string', format: 'date-time' },
      targetPct: { type: 'integer', minimum: 1, maximum: 100 },
    },
  },
} as const;
const tookPartSchema = {
  body: { type: 'object', required: ['tookPart'], additionalProperties: false, properties: { tookPart: { type: 'boolean' } } },
} as const;

const draftSchema = {
  body: {
    type: 'object',
    required: ['title', 'domain', 'verificationMethod', 'ageAttested', 'usAttested', 'acceptTerms'],
    additionalProperties: false,
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 200 },
      domain: { type: 'string', pattern: DOMAIN_PATTERN, maxLength: 253 },
      verificationMethod: { type: 'string', enum: ['sso_google', 'sso_microsoft', 'email_code'] },
      hasExistingUnion: { type: 'boolean' },
      codeIsEnough: { type: 'boolean' },
      ageAttested: { type: 'boolean' },
      usAttested: { type: 'boolean' },
      acceptTerms: { type: 'boolean' },
      acceptedPolicyVersion: { type: 'string', minLength: 1, maxLength: 100 },
      acceptedPolicyTextSha256: { type: 'string', minLength: 64, maxLength: 64 },
      acceptedPolicyLanguage: { type: 'string', minLength: 2, maxLength: 16 },
    },
  },
} as const;

interface DraftBody {
  title: string;
  domain: string;
  verificationMethod: VerificationMethod;
  hasExistingUnion?: boolean;
  codeIsEnough?: boolean;
  ageAttested: boolean;
  usAttested: boolean;
  acceptTerms: boolean;
  acceptedPolicyVersion?: string;
  acceptedPolicyTextSha256?: string;
  acceptedPolicyLanguage?: string;
}

const closeSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      reason: { type: 'string', enum: ['completed_strike', 'cancelled'] },
    },
  },
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string' } },
  },
} as const;

interface CloseBody {
  reason?: 'completed_strike' | 'cancelled';
}

const SEALED_EVENT_DETAILS = { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_DETAILS_MAX } as const;

type EventDetails = { text: string | null; sealed: boolean };

function eventDetailsFrom(plain: string | undefined, sealed: string | undefined): EventDetails | { refusal: string } {
  if (sealed === undefined) return { text: plain?.trim() || null, sealed: false };
  if (plain !== undefined) return { refusal: 'sealed_text_not_allowed' };
  return { text: sealed, sealed: true };
}

const scheduleSchema = {
  body: {
    type: 'object',
    required: ['strikeDate'],
    additionalProperties: false,
    properties: {
      strikeDate: { type: 'string', format: 'date-time' },
      strikeEnd: { type: 'string', format: 'date-time' },
      checkinEnabled: { type: 'boolean' },
      strikeDetails: { type: 'string', maxLength: PLAIN_LIMITS.details },
      strikeDetailsSealed: SEALED_EVENT_DETAILS,
    },
  },
  params: {
    type: 'object',
    required: ['id'],
    properties: { id: { type: 'string' } },
  },
} as const;

interface ScheduleBody {
  strikeDate: string;
  strikeEnd?: string;
  checkinEnabled?: boolean;
  strikeDetails?: string;
  strikeDetailsSealed?: string;
}

interface LeadWordsBody {
  reason?: string;
  reasonSealed?: string;
  summary?: string;
  summarySealed?: string;
  mentions?: string[];
  frankingTag?: string;
}
interface LeadWords {
  text: string;
  sealed?: { mentionHandles: string[]; frankingTag: string };
}
function leadWordsKind(words: LeadWords): { textSealed?: true; mentionHandles?: string[]; frankingTag?: string } {
  return words.sealed ? { textSealed: true, mentionHandles: words.sealed.mentionHandles, frankingTag: words.sealed.frankingTag } : {};
}

const SEALED_LEAD_WORDS = { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_REASON_MAX } as const;
const SENT_MENTIONS = { type: 'array', items: { type: 'string', pattern: SENT_MENTION_PATTERN }, maxItems: MAX_SENT_MENTIONS } as const;

const cancelStrikeSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      reason: { type: 'string', minLength: 1, maxLength: 2000 },
      reasonSealed: SEALED_LEAD_WORDS,
      mentions: SENT_MENTIONS,
      frankingTag: { type: 'string', pattern: FRANKING_VALUE },
    },
  },
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
} as const;

const completeStrikeSchema = {
  body: {
    type: 'object',
    additionalProperties: false,
    properties: {
      summary: { type: 'string', minLength: 1, maxLength: 2000 },
      summarySealed: SEALED_LEAD_WORDS,
      mentions: SENT_MENTIONS,
      frankingTag: { type: 'string', pattern: FRANKING_VALUE },
    },
  },
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
} as const;

const scheduleMeetingSchema = {
  body: {
    type: 'object',
    required: ['meetingDate'],
    additionalProperties: false,
    properties: {
      meetingDate: { type: 'string', format: 'date-time' },
      meetingEnd: { type: 'string', format: 'date-time' },
      meetingDetails: { type: 'string', maxLength: PLAIN_LIMITS.details },
      meetingDetailsSealed: SEALED_EVENT_DETAILS,
    },
  },
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
} as const;

interface ScheduleMeetingBody {
  meetingDate: string;
  meetingEnd?: string;
  meetingDetails?: string;
  meetingDetailsSealed?: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// A strike or meeting can be set at most 90 days ahead, so a far-off date cannot keep an abandoned group's
// data from being deleted for inactivity.
const MAX_EVENT_HORIZON_MS = 90 * MS_PER_DAY;

// The date the dashboards show for deletion after inactivity. It follows the same rule as the deletion
// itself, and is left empty while a strike or meeting is still ahead.
function computeAutoDeleteAt(
  initiative: { lastOrganizerActivityAt: Date; strikeDate: Date | null; meetingDate: Date | null },
  days: number,
): string | null {
  const now = Date.now();
  const strikeMs = initiative.strikeDate?.getTime() ?? null;
  const meetingMs = initiative.meetingDate?.getTime() ?? null;
  const hasFutureEvent = (strikeMs != null && strikeMs > now) || (meetingMs != null && meetingMs > now);
  if (hasFutureEvent) {
    return null;
  }
  const grace = PAST_EVENT_GRACE_DAYS * MS_PER_DAY;
  let erasableAtMs = initiative.lastOrganizerActivityAt.getTime() + days * MS_PER_DAY;
  if (strikeMs != null) erasableAtMs = Math.max(erasableAtMs, strikeMs + grace);
  if (meetingMs != null) erasableAtMs = Math.max(erasableAtMs, meetingMs + grace);
  return new Date(erasableAtMs).toISOString();
}

export async function registerInitiativeRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const publicSummaryRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'public-summary:ip', limits: PUBLIC_SUMMARY_LIMITS, identify: byIp },
  ]);
  const draftRateLimit = rateLimit(app.redis, [{ keyPrefix: 'draft:ip', limits: DRAFT_LIMITS, identify: byIp }]);
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'initiative-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const organizerBroadcastRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'org-broadcast', limits: ORGANIZER_BROADCAST_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const dataRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'initiative-data', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  const joinPreview = (initiative: Initiative) => ({
    id: initiative.id,
    title: initiative.title,
    domain: initiative.domain,
    verificationMethod: initiative.verificationMethod,
    codeIsEnough: initiative.codeIsEnough,
    codeJoinPaused: initiative.codeJoinPaused,
  });

  // The group's preview and summary. A caller with no session in this group gets only the ID, title,
  // workplace domain, sign-in method, and whether joining by the code alone is on and paused: no activity,
  // counts, dates or members. Once the invite code was changed, the ID alone shows a visitor nothing.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id',
    { preHandler: [publicSummaryRateLimit, optionalAuth(config)] },
    async (request, reply) => {
    const initiative = await findInitiativeById(app.db, request.params.id, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }
    const isMember = request.auth?.initiativeId === initiative.id;
    if (!isMember) {
      if (!isCurrentCode(initiative, null)) {
        if (request.headers.authorization && !request.auth) {
          reply.code(401);
          return { error: 'invalid_access_token' };
        }
        reply.code(403);
        return { error: INVITE_CODE_NOT_CURRENT };
      }
      return joinPreview(initiative);
    }

    // Every member, the organizers included, gets the full summary: totals, never who is behind them. Every
    // count moves in five-minute steps, in every group, and the reader's own new answers are added for them
    // alone. Only the main organizer is also told, as a yes or no, of a burst of joins.
    const split = await countsAreSplit(app.db, app.redis, initiative.id, initiative.codeIsEnough);
    const mark = snapshotMark(config.rosterVisibilityWindowMs);
    const own = await ownAdds(app.db, app.keyManager, await memberParticipantId(app.db, request.auth, initiative.id), mark.asOf);
    const snapshot = shownCounts(
      await rawCountSnapshot(app.db, app.redis, app.keyManager, initiative.id, config.rosterVisibilityWindowMs),
      own,
    );
    const majorityTest = await readMajorityTest(app.db, app.keyManager, initiative.id);
    return {
      id: initiative.id,
      title: initiative.title,
      domain: initiative.domain,
      description: initiative.description,
      ...(initiative.descriptionSealed ? { descriptionSealed: true as const } : {}),
      verificationMethod: initiative.verificationMethod,
      codeIsEnough: initiative.codeIsEnough,
      codeJoinPaused: initiative.codeJoinPaused,
      postingConfirmedOnly: initiative.postingConfirmedOnly,
      inviteCodeChanged: initiative.inviteEnding !== null,
      split: split
        ? {
            members: snapshot.members,
            pledges: snapshot.pledges,
            strike: snapshot.strike,
            meeting: snapshot.meeting,
            test: snapshot.test,
            testTookPart: snapshot.testTookPart,
          }
        : null,
      countsAsOf: mark.asOf ? mark.asOf.toISOString() : null,
      nextMarkInMs: msUntilNextRosterMark(config.rosterVisibilityWindowMs),
      addedForYou: COUNT_KINDS.filter((kind) => own[kind] !== undefined),
      codeJoinBurst: isMainOrganizer(request.auth, initiative.id) && initiative.codeIsEnough
        ? isBurst(await codeJoinsLastHour(app.redis, initiative.id))
        : false,
      status: initiative.status,
      estimatedUnitSize: initiative.estimatedUnitSize,
      pledgeCount: snapshot.pledges.all,
      industry: initiative.industry,
      hasExistingUnion: initiative.hasExistingUnion,
      unionDriveStartedAt: initiative.unionDriveStartedAt,
      strikeDate: initiative.strikeDate,
      strikeEnd: initiative.strikeEnd,
      strikeDetails: initiative.strikeDetailsEnc
        ? await app.keyManager.unwrapDek(initiative.contentDekRef, initiative.strikeDetailsEnc).catch(() => '[unavailable]')
        : null,
      strikeDetailsSealed: initiative.strikeDetailsSealed,
      meetingDate: initiative.meetingDate,
      meetingEnd: initiative.meetingEnd,
      meetingDetails: initiative.meetingDetailsEnc
        ? await app.keyManager.unwrapDek(initiative.contentDekRef, initiative.meetingDetailsEnc).catch(() => '[unavailable]')
        : null,
      meetingDetailsSealed: initiative.meetingDetailsSealed,
      meetingCommitmentCount: snapshot.meeting.all,
      majorityTest: publicTest(majorityTest),
      testCommittedCount: majorityTest ? snapshot.test.all : 0,
      testTookPartCount: majorityTest ? snapshot.testTookPart.all : 0,
      checkinEnabled: initiative.checkinEnabled,
      checkinActive: isCheckinOpen(initiative),
      checkinStartedAt: initiative.checkinStartedAt,
      participantCount: snapshot.members.all,
      strikeCommitmentCount: snapshot.strike.all,
      organizerAvatar: initiative.organizerAvatar,
      organizerEmblem: initiative.organizerEmblem,
      organizerUsername: initiative.organizerUsername,
      organizerName: await findOrganizerSealedName(app.db, initiative.id, initiative.contentDekRef, app.keyManager),
      autoDeleteAt: computeAutoDeleteAt(initiative, config.inactivityAutoDeleteDays),
      autoDeleteDays: config.inactivityAutoDeleteDays,
      // One flag for paused posting, whether a freeze or a legal hold caused it, so the summary does not
      // say which. The banner's reference looks the same either way.
      frozen: initiative.frozen || initiative.legalHold,
      pauseReference: initiative.pauseReference,
      professionalOrganizers: config.professionalOrganizersEnabled,
      createdAt: initiative.createdAt,
    };
  });

  // The Data tab, for this group's members and organizers only: the full listing, one page of a category,
  // or everything one key protects. The server decides for each viewer what is shown and what is withheld,
  // and the full listing is marked not to be cached.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/data',
    { preHandler: [requireAuth(config), dataRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const auth = request.auth;
      if (!auth || auth.initiativeId !== initiativeId || (auth.role !== 'organizer' && auth.role !== 'participant')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      await collapseClosedPollsForInitiative(app.db, initiativeId, app.keyManager).catch((err) =>
        app.log.warn({ err }, 'poll collapse-on-data-tab failed'),
      );
      reply.header('Cache-Control', 'private, no-store');
      return buildDataInventory(app.db, initiative, { role: auth.role, subjectId: auth.subjectId, participantId: await memberParticipantId(app.db, auth, initiative.id), isLead: await isLead(app.db, auth, initiative.id), verifiedChat: await verifiedChatStanding(app.db, app.keyManager, auth, initiative.id), totalsWindowMs: config.rosterVisibilityWindowMs, professionalOrganizers: config.professionalOrganizersEnabled }, config.mediaUploadsEnabled, app.keyManager);
    },
  );

  app.get<{ Params: { id: string; keyNum: string }; Querystring: { cursor?: string; limit?: number } }>(
    '/initiatives/:id/data/key/:keyNum',
    {
      preHandler: [requireAuth(config), dataRateLimit],
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: DATA_MAX_PAGE_SIZE },
            cursor: { type: 'string', maxLength: 256 },
          },
        },
        params: {
          type: 'object',
          required: ['id', 'keyNum'],
          properties: { id: { type: 'string' }, keyNum: { type: 'string', enum: ['1', '2', 'e2ee'] } },
        },
      },
    },
    async (request, reply) => {
      const { id: initiativeId, keyNum } = request.params;
      const auth = request.auth;
      if (!auth || auth.initiativeId !== initiativeId || (auth.role !== 'organizer' && auth.role !== 'participant')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const page = await buildKeyViewPage(
        app.db,
        initiative,
        { role: auth.role, subjectId: auth.subjectId, participantId: await memberParticipantId(app.db, auth, initiative.id), isLead: await isLead(app.db, auth, initiative.id), verifiedChat: await verifiedChatStanding(app.db, app.keyManager, auth, initiative.id), totalsWindowMs: config.rosterVisibilityWindowMs },
        keyNum === '1' ? 1 : keyNum === '2' ? 2 : 'e2ee',
        { limit: request.query.limit ?? DATA_PAGE_SIZE, cursor: request.query.cursor ?? null },
        config.mediaUploadsEnabled,
        app.keyManager,
      );
      return page;
    },
  );

  app.get<{
    Params: { id: string; key: string };
    Querystring: { cursor?: string; limit?: number };
  }>(
    '/initiatives/:id/data/category/:key',
    {
      preHandler: [requireAuth(config), dataRateLimit],
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: DATA_MAX_PAGE_SIZE },
            cursor: { type: 'string', maxLength: 128 },
          },
        },
        params: {
          type: 'object',
          required: ['id', 'key'],
          properties: { id: { type: 'string' }, key: { type: 'string', maxLength: 64 } },
        },
      },
    },
    async (request, reply) => {
      const { id: initiativeId, key } = request.params;
      const auth = request.auth;
      if (!auth || auth.initiativeId !== initiativeId || (auth.role !== 'organizer' && auth.role !== 'participant')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const page = await getCategoryPage(
        app.db,
        initiative,
        { role: auth.role, subjectId: auth.subjectId, participantId: await memberParticipantId(app.db, auth, initiative.id), isLead: await isLead(app.db, auth, initiative.id), verifiedChat: await verifiedChatStanding(app.db, app.keyManager, auth, initiative.id), totalsWindowMs: config.rosterVisibilityWindowMs },
        key,
        { limit: request.query.limit ?? DATA_PAGE_SIZE, cursor: request.query.cursor ?? null },
        config.mediaUploadsEnabled,
        app.keyManager,
      );
      if (!page) {
        reply.code(404);
        return { error: 'unknown_category' };
      }
      return { records: page.records, pagination: { hasMore: page.hasMore, cursor: page.cursor } };
    },
  );

  // For the organizers: the handles of members who are muted, and the check-in count. It does not return
  // the member list.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/lead-context',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const context = await leadModerationContext(app.db, initiativeId);
      const joining = await readJoiningSettings(app.db, initiativeId, app.keyManager);
      const split = joining ? await countsAreSplit(app.db, app.redis, initiativeId, joining.codeIsEnough) : false;
      const mark = snapshotMark(config.rosterVisibilityWindowMs);
      const own = await ownAdds(app.db, app.keyManager, await memberParticipantId(app.db, request.auth, initiativeId), mark.asOf);
      const snap = shownCounts(await rawCountSnapshot(app.db, app.redis, app.keyManager, initiativeId, config.rosterVisibilityWindowMs), own);
      return {
        mutedHandles: context.mutedHandles,
        checkedInCount: snap.checkins.all,
        ...(split ? { checkinSplit: snap.checkins } : {}),
        countsAsOf: mark.asOf ? mark.asOf.toISOString() : null,
        nextMarkInMs: msUntilNextRosterMark(config.rosterVisibilityWindowMs),
        addedForYou: own.checkins ? ['checkins'] : [],
      };
    },
  );

  // For every member: each finished poll, strike, meeting and structure test with how many took part, as
  // totals only. Entries from the Verified chat go only to those who can read it.
  app.get<{ Params: { id: string }; Querystring: { before?: string } }>(
    '/initiatives/:id/participation',
    {
      preHandler: requireAuth(config),
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: { before: { type: 'string', maxLength: 128 } },
        },
      },
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!request.auth || request.auth.initiativeId !== initiativeId) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const before = request.query.before === undefined ? null : parseParticipationCursor(request.query.before);
      if (request.query.before !== undefined && !before) {
        reply.code(400);
        return { error: 'invalid_cursor' };
      }
      const includeVerified = await canReadVerified(app.db, app.keyManager, request.auth, initiativeId);
      const page = await pageParticipation(app.db, app.keyManager, initiativeId, includeVerified, { before, limit: PARTICIPATION_PAGE });
      if (before) return page;
      const { rows } = await app.db.query<{ count: number }>(
        'select count from organizing_conversations_weekly where initiative_id = $1 and week = $2',
        [initiativeId, currentEpoch()],
      );
      return { ...page, lastTest: await lastCompletedTest(app.db, app.keyManager, initiativeId), conversationsThisWeek: rows[0]?.count ?? 0 };
    },
  );

  // The same preview for a group whose invite code was changed: the current code goes in the request's body,
  // so it stays out of the address. A code that is not the current one shows nothing about the group.
  app.post<{ Params: { id: string }; Body: { inviteEnding?: string } }>(
    '/initiatives/:id/join-preview',
    {
      schema: {
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
        body: { type: 'object', additionalProperties: false, properties: { inviteEnding: inviteEndingProperty } },
      },
      preHandler: publicSummaryRateLimit,
    },
    async (request, reply) => {
      const initiative = await findInitiativeById(app.db, request.params.id, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if (!isCurrentCode(initiative, request.body.inviteEnding)) {
        reply.code(403);
        return { error: INVITE_CODE_NOT_CURRENT };
      }
      const workAccount = initiative.verificationMethod === 'sso_google' || initiative.verificationMethod === 'sso_microsoft';
      return {
        ...joinPreview(initiative),
        ...(workAccount && initiative.inviteEnding !== null
          ? { joinTicket: issueJoinTicket(config.jwtSigningSecret, initiative.id, initiative.inviteEnding) }
          : {}),
      };
    },
  );

  // For the organizers: the group's join link, which carries the invite code, a QR code of it, and the second
  // part of the code once it was changed.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/join-qr',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const { inviteEnding } = initiative;
      const joinUrl = `${config.frontendOrigin}/join/${initiativeId}${inviteEnding === null ? '' : `-${inviteEnding}`}`;
      return { joinUrl, inviteEnding, qrCodePngBase64: await generateQrPngBase64(joinUrl) };
    },
  );

  // The organizers set or clear the group's description, plain or sealed in a browser. A muted organizer
  // is refused, and once the group's history is marked sealed only a sealed description is accepted.
  app.patch<{ Body: { description?: string; descriptionSealed?: string }; Params: { id: string } }>(
    '/initiatives/:id',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            description: { type: 'string', maxLength: PLAIN_LIMITS.description },
            descriptionSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_DESCRIPTION_MAX },
          },
        },
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const { description, descriptionSealed } = request.body;
      if ((description === undefined) === (descriptionSealed === undefined)) {
        reply.code(400);
        return { error: description === undefined ? 'description_required' : 'sealed_text_not_allowed' };
      }
      const sealed = descriptionSealed !== undefined;
      if (sealed && (await sealedUnderOldKey(app.db, initiativeId, 'all', [descriptionSealed]))) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (!sealed && description!.trim() !== '' && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const text = sealed ? descriptionSealed! : description!.trim();
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) return { refused: stillAllowed } as const;
        return updateInitiativeDescription(client, initiativeId, text || null, app.keyManager, { sealed });
      }, { plain: !sealed && description!.trim() !== '' });
      if (outcome === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (outcome === 'sealed_text_required') {
        reply.code(400);
        return { error: outcome };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome && 'refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      return { description: outcome.description, ...(outcome.descriptionSealed ? { descriptionSealed: true as const } : {}) };
    },
  );

  // The main organizer's own avatar and mark. Each choice is also added to a platform-wide tally of
  // choices that names no group and no member.
  app.patch<{ Body: { avatar: string }; Params: { id: string } }>(
    '/initiatives/:id/avatar',
    {
      schema: {
        body: {
          type: 'object',
          required: ['avatar'],
          additionalProperties: false,
          properties: { avatar: { type: 'string', enum: [...AVATAR_KEYS] } },
        },
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(isMainOrganizer(request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        updateOrganizerAvatar(client, initiativeId, request.body.avatar, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      await recordAppearancePick(app.db, 'avatar', request.body.avatar).catch(() => undefined);
      return { avatar: request.body.avatar };
    },
  );

  app.patch<{ Body: { emblem: string }; Params: { id: string } }>(
    '/initiatives/:id/organizer-emblem',
    {
      schema: {
        body: {
          type: 'object',
          required: ['emblem'],
          additionalProperties: false,
          properties: { emblem: { type: 'string', maxLength: 32 } },
        },
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(isMainOrganizer(request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const { emblem } = request.body;
      if (!isValidEmblem(emblem)) {
        reply.code(400);
        return { error: 'invalid_emblem' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        updateOrganizerEmblem(client, initiativeId, emblem, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      await recordAppearancePick(app.db, 'emblem', emblem).catch(() => undefined);
      return { organizerEmblem: emblem };
    },
  );

  // The join blocklist, for groups that join by email code, managed by the organizers. An address must be
  // at the group's domain and is kept only as its identity fingerprint, made as a joiner's is. A label
  // must arrive sealed with the organizers' room key, and the list never shows the fingerprint.
  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/email-blocklist',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const entries = await listBlockedEmails(app.db, initiativeId, app.keyManager);
      return { entries };
    },
  );

  const blocklistAddSchema = {
    body: {
      type: 'object',
      required: ['email'],
      additionalProperties: false,
      properties: {
        email: { type: 'string', format: 'email', maxLength: 320 },
        label: { type: 'string', maxLength: 80 },
        labelSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_BLOCKLIST_LABEL_MAX },
      },
    },
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  } as const;

  app.post<{ Body: { email: string; label?: string; labelSealed?: string }; Params: { id: string } }>(
    '/initiatives/:id/email-blocklist',
    { schema: blocklistAddSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if (initiative.verificationMethod !== 'email_code') {
        reply.code(400);
        return { error: 'blocklist_email_code_only' };
      }
      const normalized = normalizeEmail(request.body.email);
      if (normalized.split('@')[1] !== initiative.domain) {
        reply.code(400);
        return { error: 'domain_mismatch' };
      }
      const initiativeKey = await app.keyManager.deriveIdentityKey(initiative.contentDekRef, initiativeId);
      const digest = computeIdentityDigest(initiativeKey, normalized);
      const plainLabel = request.body.label?.trim() || null;
      const sealedLabel = request.body.labelSealed ?? null;
      if (plainLabel !== null && sealedLabel !== null) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      if (plainLabel !== null) {
        reply.code(400);
        return { error: 'sealed_text_required' };
      }
      if (sealedLabel !== null && (await sealedUnderOldKey(app.db, initiativeId, 'leads', [sealedLabel]))) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      const label = sealedLabel ?? plainLabel;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return 'revoked' as const;
        return addBlockedEmail(client, initiativeId, digest, label, app.keyManager);
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      reply.code(201);
      return { added: true };
    },
  );

  app.delete<{ Params: { id: string; entryId: string } }>(
    '/initiatives/:id/email-blocklist/:entryId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id', 'entryId'],
          properties: { id: { type: 'string' }, entryId: { type: 'string' } },
        },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId, entryId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return 'revoked' as const;
        return removeBlockedEmail(client, initiativeId, entryId);
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'blocklist_entry_not_found' };
      }
      return { removed: true };
    },
  );

  // The main organizer's optional display name. It arrives only as a hash, with a copy sealed to their own
  // key, so this route never receives the name itself. It cannot be cleared while a handover is on offer.
  app.patch<{ Body: { username: string }; Params: { id: string } }>(
    '/initiatives/:id/organizer-username',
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
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(isMainOrganizer(request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const body = request.body as { username?: string; usernameHash?: string; usernameSelf?: string };
      if ((body.username === undefined) === (body.usernameHash === undefined) || (body.usernameHash !== undefined) !== (body.usernameSelf !== undefined)) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      if (body.username?.trim()) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const newName: NameKey | null = body.usernameHash !== undefined ? { usernameHash: body.usernameHash } : null;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) return { refused: stillAllowed } as const;
        if (newName === null && (await findLiveHandoverOffer(client, initiativeId))) {
          return 'handover_offered' as const;
        }
        return updateOrganizerUsername(client, initiativeId, newName, app.keyManager, body.usernameSelf ?? null);
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'handover_offered') {
        reply.code(409);
        return { error: 'handover_offered' };
      }
      if (outcome && typeof outcome === 'object' && 'refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      return { organizerUsername: null };
    },
  );

  // The organizers set the estimated number of eligible coworkers and the workplace industry.
  app.patch<{ Body: { estimatedUnitSize: number | null }; Params: { id: string } }>(
    '/initiatives/:id/estimated-unit-size',
    {
      schema: {
        body: {
          type: 'object',
          required: ['estimatedUnitSize'],
          additionalProperties: false,
          properties: { estimatedUnitSize: { type: ['integer', 'null'], minimum: 1, maximum: 100000 } },
        },
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return 'revoked' as const;
        await updateEstimatedUnitSize(client, initiativeId, request.body.estimatedUnitSize, app.keyManager);
        await touchOrganizerActivity(client, initiativeId);
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      return { estimatedUnitSize: request.body.estimatedUnitSize };
    },
  );

  app.patch<{ Body: { industry: string | null }; Params: { id: string } }>(
    '/initiatives/:id/industry',
    {
      schema: {
        body: {
          type: 'object',
          required: ['industry'],
          additionalProperties: false,
          properties: { industry: { type: ['string', 'null'], maxLength: 64 } },
        },
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
      preHandler: [requireAuth(config), writeRateLimit],
    },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(await isLead(app.db, request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const { industry } = request.body;
      if (industry !== null && !isIndustry(industry)) {
        reply.code(400);
        return { error: 'invalid_industry' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await isLead(client, request.auth, initiativeId))) return 'revoked' as const;
        await updateIndustry(client, initiativeId, industry, app.keyManager);
        await touchOrganizerActivity(client, initiativeId);
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'revoked') {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      return { industry };
    },
  );

  // Starting the union drive opens pledges, posts an announcement and queues a notification. It needs an
  // estimate and no existing union, and happens once.
  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/union-drive/start',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if (initiative.frozen || initiative.legalHold) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (initiative.hasExistingUnion) {
        reply.code(400);
        return { error: 'union_already_exists' };
      }
      if (initiative.unionDriveStartedAt) {
        reply.code(400);
        return { error: 'union_drive_already_started' };
      }
      if (initiative.estimatedUnitSize == null) {
        reply.code(400);
        return { error: 'estimated_unit_size_required' };
      }

      const client = await app.db.connect();
      let post;
      let updated;
      try {
        await client.query('begin');
        const guard = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string }>(
          'select frozen, legal_hold, close_requested_at, status from initiatives where id = $1 for update',
          [initiativeId],
        );
        const g = guard.rows[0];
        if (!g || g.frozen || g.legal_hold || g.close_requested_at !== null || g.status === 'closing') {
          await client.query('rollback');
          reply.code(403);
          return { error: 'initiative_frozen' };
        }
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) {
          await client.query('rollback');
          reply.code(403);
          return { error: stillAllowed };
        }
        updated = await startUnionDrive(client, initiativeId, app.keyManager);
        if (!updated) {
          await client.query('rollback');
          reply.code(400);
          return { error: 'union_drive_already_started' };
        }
        await touchOrganizerActivity(client, initiativeId);
        post = await insertPost(client, {
          initiativeId,
          type: 'update',
          content: UNION_DRIVE_ANNOUNCEMENT,
          question: null,
          options: null,
          closesAt: null,
          authorType: 'organizer',
          authorParticipantId: null,
          notify: true,
          automated: true,
        }, app.keyManager);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }

      await publishAnnouncement(initiativeId, post);
      try {
        await enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind: 'union_drive_started' });
      } catch (err) {
        app.log.warn({ err }, 'union drive started but the notification enqueue failed');
      }

      return { unionDriveStartedAt: updated.unionDriveStartedAt };
    },
  );

  // The main organizer's own notification contact. Only they may see which channels are on or change them,
  // and the address is encrypted with the contact key and never sent back. Changing it needs their key's
  // sign-in value and cancels any reset link in flight. A phone number is refused while texts are off.
  const organizerNotifySchema = {
    body: {
      type: 'object',
      required: [],
      additionalProperties: false,
      properties: {
        notifyEmail: { type: ['string', 'null'], minLength: 1, maxLength: 256 },
        notifyEmailDigests: { type: 'boolean' },
        notifyPhone: { type: ['string', 'null'], minLength: 1, maxLength: 256 },
      signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
      notifyLang: { type: ['string', 'null'], enum: [...LOCALES, null] },
      },
    },
    params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  } as const;

  app.get<{ Params: { id: string } }>(
    '/initiatives/:id/organizer-notify-preference',
    { preHandler: requireAuth(config) },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(isMainOrganizer(request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const prefs = await getOrganizerNotifyPrefs(app.db, initiativeId);
      return {
        notifyEmail: prefs.email,
        notifyEmailDigests: prefs.emailDigests,
        notifyPhone: prefs.phone,
        notifyLang: prefs.lang,
      };
    },
  );

  app.patch<{
    Body: {
      notifyEmail?: string | null;
      notifyEmailDigests?: boolean;
      notifyPhone?: string | null;
      notifyLang?: Locale | null;
      signIn?: string;
    };
    Params: { id: string };
  }>(
    '/initiatives/:id/organizer-notify-preference',
    { schema: organizerNotifySchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!(isMainOrganizer(request.auth, initiativeId))) {
        reply.code(403);
        return { error: 'organizer_only' };
      }
      const { notifyEmail, notifyEmailDigests, notifyPhone, notifyLang, signIn } = request.body;
      if (typeof notifyPhone === 'string' && !config.smsNotificationsEnabled) {
        reply.code(400);
        return { error: 'sms_unavailable' };
      }

      const changingContact = notifyEmail !== undefined || notifyPhone !== undefined;
      if (changingContact) {
        if (!signIn) {
          reply.code(400);
          return { error: 'organizer_key_required' };
        }
        const proved = await verifyOrganizerKey(app.db, initiativeId, signIn);
        if (!proved || proved.credentialId !== request.auth?.subjectId) {
          reply.code(403);
          return { error: 'organizer_key_incorrect' };
        }
        if (proved.authGeneration !== request.auth!.gen) {
          reply.code(401);
          return { error: 'invalid_access_token' };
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
          && !(await sessionStillCurrentLocked(
            client,
            'organizer',
            request.auth!.subjectId!,
            request.auth!.gen,
          ))) {
          return null;
        }
        const storedLang = await setOrganizerContact(client, initiativeId, {
          emailEnc,
          emailDigests: notifyEmailDigests,
          phoneEnc,
          lang: notifyLang,
        });
        if (changingContact && request.auth?.subjectId) {
          await forgetRecoveryRequestsForSubject(client, { organizerCredentialId: request.auth.subjectId });
        }
        await touchOrganizerActivity(client, initiativeId);
        return storedLang;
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

  // The policy edition in force, open to anyone, with a digest of its text in each published language. The
  // create and join forms show it and send it back with an acceptance.
  app.get('/policy', async () => ({
    version: config.policyVersion,
    textSha256: config.policyTexts[POLICY_LANGUAGE_DEFAULT] ?? '',
    texts: config.policyTexts,
    effectiveDate: config.policyEffectiveDate,
    inEffect: isPolicyInEffect(config.policyEffectiveDate, config.policyEffectiveTimeZone),
  }));

  // The first step of creating a group. The age, location and policy attestations must all be given, and
  // the edition accepted must be the one in force. Only a draft is stored, until the organizer proves they
  // belong to the workplace.
  app.post<{ Body: DraftBody }>('/initiatives/draft', { schema: draftSchema, preHandler: draftRateLimit }, async (request, reply) => {
    const { title, domain, verificationMethod, hasExistingUnion, codeIsEnough, ageAttested, usAttested, acceptTerms,
      acceptedPolicyVersion, acceptedPolicyTextSha256, acceptedPolicyLanguage } = request.body;
    if (ageAttested !== true || usAttested !== true || acceptTerms !== true) {
      reply.code(400);
      return { error: 'attestations_required' };
    }
    const assentClaim = { acceptedPolicyVersion, acceptedPolicyTextSha256, acceptedPolicyLanguage };
    const incomplete = policyAssentIncomplete(config, assentClaim);
    if (incomplete) {
      reply.code(400);
      return incomplete;
    }
    const mismatch = policyAssentMismatch(config, assentClaim);
    if (mismatch) {
      reply.code(409);
      return mismatch;
    }
    const draftToken = await createInitiativeDraft(app.redis, {
      title,
      domain: domain.toLowerCase(),
      verificationMethod,
      hasExistingUnion: hasExistingUnion ?? false,
      codeIsEnough: codeIsEnough === true,
      policyVersion: acceptedPolicyVersion,
      policyTextSha256: acceptedPolicyTextSha256,
      policyTextLanguage: acceptedPolicyLanguage,
    });
    reply.code(201);
    return { draftToken };
  });

  // Closing a group, by the main organizer only, while they still hold the seat. It is refused while the
  // group is frozen or under a legal hold. Once it is recorded, a closure notice is queued and the closing
  // process is asked to destroy the group's keys and delete its data after a grace period.
  app.post<{ Body: CloseBody; Params: { id: string } }>(
    '/initiatives/:id/close',
    { schema: closeSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if (!isMainOrganizer(request.auth, initiativeId)) {
        reply.code(403);
        return { error: 'organizer_only' };
      }

      if (await isInitiativeFrozen(app.db, initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }

      const client = await app.db.connect();
      let blocked = false;
      let superseded = false;
      try {
        await client.query('begin');
        const { rows } = await client.query<{ frozen: boolean; legal_hold: boolean; status: string }>(
          'select frozen, legal_hold, status from initiatives where id = $1 for update',
          [initiativeId],
        );
        const row = rows[0];
        if (!row || row.frozen || row.legal_hold || row.status === 'closing') {
          await client.query('rollback');
          blocked = true;
        } else {
          if (!(await organizerCredentialStillLive(client, request.auth, initiativeId))) {
            await client.query('rollback');
            superseded = true;
          } else {
            await recordCloseIntent(client, initiativeId);
            await client.query('commit');
          }
        }
      } catch (err) {
        await client.query('rollback').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
      if (blocked) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (superseded) {
        reply.code(403);
        return { error: 'session_superseded' };
      }
      try {
        await enqueueCloseInitiative(app.closeInitiativeQueue, { initiativeId, reason: request.body.reason }, config.closeGracePeriodMs);
      } catch (err) {
        app.log.warn({ err }, 'close intent committed but the deletion enqueue failed; the sweep reconciler will retry');
      }
      try {
        const firstNotice = await app.redis.set(`closure-notice:${initiativeId}`, '1', 'EX', 300, 'NX');
        if (firstNotice) {
          await enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind: 'closure' });
        }
      } catch (err) {
        await app.redis.del(`closure-notice:${initiativeId}`).catch(() => undefined);
        app.log.warn({ err }, 'close intent committed but the closure-notice enqueue failed');
      }

      reply.code(202);
      return { status: 'closing' };
    },
  );

  async function publishAnnouncement(initiativeId: string, post: Awaited<ReturnType<typeof insertPost>>): Promise<void> {
    const { authorParticipantId: _omit, ...rest } = post;
    void _omit;
    const wirePost = { ...rest, agreeCount: 0, iAgreed: false, hasImage: false };
    try {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wirePost }, 'all');
    } catch (err) {
      app.log.warn({ err }, 'announcement committed but the realtime post_created publish failed');
    }
  }

  // An announcement carrying a co-organizer's own words reads in the group's voice, but records that
  // co-organizer as the one who acted, so moderation and the legal-request tools name the right person.
  async function announcementActorId(auth: FastifyRequest['auth'], initiativeId: string): Promise<string | null> {
    if (isMainOrganizer(auth, initiativeId)) return null;
    return memberParticipantId(app.db, auth, initiativeId);
  }

  const insertScheduleAnnouncement = (
    client: Parameters<typeof insertPost>[0],
    initiativeId: string,
    content: string,
    actorParticipantId: string | null,
  ) =>
    insertPost(
      client,
      {
        initiativeId,
        type: 'update',
        content,
        question: null,
        options: null,
        closesAt: null,
        authorType: 'organizer',
        authorParticipantId: null,
        actorParticipantId,
        notify: true,
        automated: true,
      },
      app.keyManager,
    );

  // The organizers schedule or reschedule a strike. The change and its feed announcement are saved
  // together under the group's lock, and only then are members notified. A muted organizer is refused.
  app.post<{ Body: ScheduleBody; Params: { id: string } }>(
    '/initiatives/:id/schedule',
    { schema: scheduleSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }

      if (await isInitiativeFrozen(app.db, initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }

      const strikeDate = new Date(request.body.strikeDate);
      if (strikeDate.getTime() <= Date.now()) {
        reply.code(400);
        return { error: 'strike_date_must_be_in_the_future' };
      }
      if (strikeDate.getTime() > Date.now() + MAX_EVENT_HORIZON_MS) {
        reply.code(400);
        return { error: 'strike_date_too_far_in_future' };
      }

      const strikeEnd = request.body.strikeEnd ? new Date(request.body.strikeEnd) : null;
      if (strikeEnd && strikeEnd.getTime() <= strikeDate.getTime()) {
        reply.code(400);
        return { error: 'strike_end_must_be_after_start' };
      }

      const details = eventDetailsFrom(request.body.strikeDetails, request.body.strikeDetailsSealed);
      if ('refusal' in details) {
        reply.code(400);
        return { error: details.refusal };
      }
      if (await sealedUnderOldKey(app.db, request.params.id, 'all', [request.body.strikeDetailsSealed])) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (!details.sealed && details.text !== null && (await plainFormRefused(app.db, request.params.id))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const actorParticipantId = await announcementActorId(request.auth, initiativeId);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) return { refused: stillAllowed } as const;
        const dekRef = await contentDekRef(client, initiativeId);
        if (dekRef && (await countShiftsOutside(client, app.keyManager, initiativeId, 'group', dekRef, strikeWindowOf(strikeDate, strikeEnd))) > 0) {
          return { conflict: 'shifts_outside_strike' } as const;
        }
        const scheduled = await scheduleStrike(
          client,
          initiativeId,
          strikeDate,
          request.body.checkinEnabled,
          details.text,
          strikeEnd,
          app.keyManager,
          details.sealed,
        );
        if (scheduled === SEALED_TEXT_REQUIRED) return { conflict: SEALED_TEXT_REQUIRED } as const;
        if (!scheduled) return null;
        await clearCheckins(client, initiativeId);
        await touchOrganizerActivity(client, initiativeId);
        const post = await insertScheduleAnnouncement(client, initiativeId, STRIKE_SCHEDULED_ANNOUNCEMENT, actorParticipantId);
        return { scheduled, post };
      }, { plain: !details.sealed && details.text !== null });
      if (outcome === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome && 'refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      if (outcome && 'conflict' in outcome) {
        reply.code(409);
        return { error: outcome.conflict };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const { scheduled: initiative, post } = outcome;

      await publishAnnouncement(initiativeId, post);
      try {
        await enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind: 'strike_scheduled' });
      } catch (err) {
        app.log.warn({ err }, 'strike scheduled but the notification enqueue failed');
      }

      return {
        initiativeId: initiative.id,
        status: initiative.status,
        strikeDate: initiative.strikeDate,
        strikeEnd: initiative.strikeEnd,
        checkinEnabled: initiative.checkinEnabled,
        strikeDetails: initiative.strikeDetailsEnc
          ? await app.keyManager.unwrapDek(initiative.contentDekRef, initiative.strikeDetailsEnc)
          : null,
        strikeDetailsSealed: initiative.strikeDetailsSealed,
      };
    },
  );

  // Cancelling or completing a strike posts the organizer's words with the final totals and keeps those
  // totals in the group's history. Then every commitment, check-in and shift sign-up for it is deleted.
  async function leadWordsFrom(initiativeId: string, body: LeadWordsBody, field: 'reason' | 'summary'): Promise<LeadWords | { refusal: string }> {
    const plain = body[field];
    const sealed = field === 'reason' ? body.reasonSealed : body.summarySealed;
    if ((plain === undefined) === (sealed === undefined)) return { refusal: `${field}_required` };
    if (sealed !== undefined) {
      if (body.frankingTag === undefined) return { refusal: 'update_required' };
      if (await sealedUnderOldKey(app.db, initiativeId, 'all', [sealed])) return { refusal: KEY_NOT_NEWEST };
      return { text: sealed, sealed: { mentionHandles: sentMentionHandles(body.mentions), frankingTag: body.frankingTag } };
    }
    if (body.mentions !== undefined || body.frankingTag !== undefined) return { refusal: 'sealed_text_required' };
    if (await plainFormRefused(app.db, initiativeId)) return { refusal: PLAIN_FORM_REFUSED };
    const text = plain!.trim();
    return text ? { text } : { refusal: `${field}_required` };
  }

  async function endScheduledStrike(
    reply: FastifyReply,
    auth: FastifyRequest['auth'],
    initiativeId: string,
    words: LeadWords,
    event: StrikeEvent,
    kind: 'strike_cancelled' | 'strike_completed',
  ) {
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }
    if (initiative.status !== 'strike_scheduled' || !initiative.strikeDate) {
      reply.code(400);
      return { error: 'no_strike_scheduled' };
    }
    if (initiative.frozen || initiative.legalHold) {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }

    const client = await app.db.connect();
    let post;
    try {
      await client.query('begin');
      const held = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string; history_sealed_at: Date | null }>(
        'select frozen, legal_hold, close_requested_at, status, history_sealed_at from initiatives where id = $1 for update',
        [initiativeId],
      );
      const gS = held.rows[0];
      if (!gS || gS.frozen || gS.legal_hold || gS.close_requested_at !== null || gS.status === 'closing') {
        await client.query('rollback');
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!words.sealed && gS.history_sealed_at !== null) {
        await client.query('rollback');
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const stillAllowed = await leadWriteRefusal(client, auth, initiativeId);
      if (stillAllowed) {
        await client.query('rollback');
        reply.code(403);
        return { error: stillAllowed };
      }
      await endStrike(client, initiativeId, app.keyManager);
      await touchOrganizerActivity(client, initiativeId);
      const shifts = await endStrikeShifts(client, app.keyManager, initiativeId, 'group', initiative.contentDekRef);
      const finalTotals = {
        committed: await countStrikeCommitments(client, initiativeId),
        checkedIn: initiative.checkinEnabled ? await countCheckedIn(client, initiativeId) : null,
        tookPart: null,
        ...(shifts.length > 0 ? { shifts } : {}),
      };
      await recordParticipation(client, app.keyManager, initiativeId, {
        kind: 'strike',
        outcome: event,
        endedAt: new Date().toISOString(),
        count: finalTotals.committed,
        secondCount: finalTotals.checkedIn,
      });
      await clearStrikeCommitments(client, initiativeId);
      await clearCheckins(client, initiativeId);
      post = await insertPost(client, {
        initiativeId,
        type: 'update',
        content: words.text,
        ...leadWordsKind(words),
        question: null,
        options: null,
        closesAt: null,
        authorType: 'organizer',
        authorParticipantId: null,
        actorParticipantId: await announcementActorId(auth, initiativeId),
        strikeEvent: event,
        finalTotals,
      }, app.keyManager);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }

    const { authorParticipantId: _omit, ...rest } = post;
    void _omit;
    const wirePost = { ...rest, agreeCount: 0, iAgreed: false, hasImage: false };
    try {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wirePost }, 'all');
    } catch (err) {
      app.log.warn({ err }, 'strike completion committed but a realtime publish failed');
    }
    try {
      await enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind });
    } catch (err) {
      app.log.warn({ err }, 'strike completion committed but the notification enqueue failed');
    }

    return { status: 'gathering', post: wirePost };
  }

  app.post<{ Body: LeadWordsBody; Params: { id: string } }>(
    '/initiatives/:id/strike/cancel',
    { schema: cancelStrikeSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const words = await leadWordsFrom(request.params.id, request.body, 'reason');
      if ('refusal' in words) {
        reply.code(words.refusal === 'update_required' || words.refusal === KEY_NOT_NEWEST ? 409 : 400);
        return { error: words.refusal };
      }
      return endScheduledStrike(reply, request.auth, initiativeId, words, 'cancelled', 'strike_cancelled');
    },
  );

  app.post<{ Body: LeadWordsBody; Params: { id: string } }>(
    '/initiatives/:id/strike/complete',
    { schema: completeStrikeSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const words = await leadWordsFrom(request.params.id, request.body, 'summary');
      if ('refusal' in words) {
        reply.code(words.refusal === 'update_required' || words.refusal === KEY_NOT_NEWEST ? 409 : 400);
        return { error: words.refusal };
      }
      return endScheduledStrike(reply, request.auth, initiativeId, words, 'completed', 'strike_completed');
    },
  );

  // A member commits to a strike, or takes it back, before it starts. Taking it back also takes them off
  // their shifts. Nothing is broadcast: the group sees the count change at the next five-minute mark, so its
  // timing does not point to who acted, and the member's reply carries the count as shown to them.
  async function guardStrikeCommitment(
    request: FastifyRequest,
    reply: FastifyReply,
    initiativeId: string,
  ): Promise<'ok' | 'handled'> {
    if ((await memberParticipantId(app.db, request.auth, initiativeId)) === null) {
      reply.code(403);
      reply.send({ error: 'participant_only' });
      return 'handled';
    }
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      reply.send({ error: 'initiative_not_found' });
      return 'handled';
    }
    if (initiative.status !== 'strike_scheduled' || !initiative.strikeDate) {
      reply.code(400);
      reply.send({ error: 'no_strike_scheduled' });
      return 'handled';
    }
    if (initiative.strikeDate.getTime() <= Date.now()) {
      reply.code(400);
      reply.send({ error: 'strike_already_started' });
      return 'handled';
    }
    return 'ok';
  }

  async function shownCount(
    request: FastifyRequest,
    initiativeId: string,
    kind: 'pledges' | 'strike' | 'meeting' | 'test' | 'took',
  ): Promise<{ count: number; countsAsOf: string | null; addedForYou: string[] }> {
    const mark = snapshotMark(config.rosterVisibilityWindowMs);
    const own = await ownAdds(app.db, app.keyManager, await memberParticipantId(app.db, request.auth, initiativeId), mark.asOf);
    const shown = shownCounts(await rawCountSnapshot(app.db, app.redis, app.keyManager, initiativeId, config.rosterVisibilityWindowMs), own);
    return {
      count: kind === 'took' ? shown.testTookPart.all : shown[kind].all,
      countsAsOf: mark.asOf ? mark.asOf.toISOString() : null,
      addedForYou: COUNT_KINDS.filter((k) => own[k] !== undefined),
    };
  }

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/strike/commit',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if ((await guardStrikeCommitment(request, reply, initiativeId)) === 'handled') return;

      const subjectId = (await memberParticipantId(app.db, request.auth, initiativeId))!;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const { rows } = await client.query<{ status: string; strike_date: Date | null }>(
          'select status, strike_date from initiatives where id = $1',
          [initiativeId],
        );
        const s = rows[0];
        if (!s || s.status !== 'strike_scheduled' || !s.strike_date) return 'no_strike';
        if (s.strike_date.getTime() <= Date.now()) return 'started';
        await commitToStrike(client, initiativeId, subjectId, app.keyManager);
        return 'ok';
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'no_strike') {
        reply.code(400);
        return { error: 'no_strike_scheduled' };
      }
      if (outcome === 'started') {
        reply.code(400);
        return { error: 'strike_already_started' };
      }
      return { committed: true, ...(await shownCount(request, initiativeId, 'strike')) };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/strike/withdraw',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if ((await guardStrikeCommitment(request, reply, initiativeId)) === 'handled') return;

      const subjectId = (await memberParticipantId(app.db, request.auth, initiativeId))!;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        await withdrawFromStrike(client, subjectId, app.keyManager);
        await withdrawFromAllShifts(client, initiativeId, 'group', subjectId, app.keyManager);
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      return { committed: false, ...(await shownCount(request, initiativeId, 'strike')) };
    },
  );

  // A member pledges support for a union, or takes it back, once the drive has started and only where no
  // union exists. The group sees the count change at the next five-minute mark, as above.
  async function guardPledge(
    request: FastifyRequest,
    reply: FastifyReply,
    initiativeId: string,
  ): Promise<'ok' | 'handled'> {
    if ((await memberParticipantId(app.db, request.auth, initiativeId)) === null) {
      reply.code(403);
      reply.send({ error: 'participant_only' });
      return 'handled';
    }
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      reply.send({ error: 'initiative_not_found' });
      return 'handled';
    }
    if (initiative.hasExistingUnion) {
      reply.code(400);
      reply.send({ error: 'union_already_exists' });
      return 'handled';
    }
    if (!initiative.unionDriveStartedAt) {
      reply.code(400);
      reply.send({ error: 'union_drive_not_started' });
      return 'handled';
    }
    return 'ok';
  }

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/pledge/commit',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if ((await guardPledge(request, reply, initiativeId)) === 'handled') return;

      const subjectId = (await memberParticipantId(app.db, request.auth, initiativeId))!;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        pledgeSupport(client, initiativeId, subjectId, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      return { pledged: true, ...(await shownCount(request, initiativeId, 'pledges')) };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/pledge/withdraw',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if ((await guardPledge(request, reply, initiativeId)) === 'handled') return;

      const subjectId = (await memberParticipantId(app.db, request.auth, initiativeId))!;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        withdrawPledge(client, subjectId, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      return { pledged: false, ...(await shownCount(request, initiativeId, 'pledges')) };
    },
  );

  // The organizers schedule or reschedule a meeting, as for a strike, with its feed announcement.

  app.post<{ Body: ScheduleMeetingBody; Params: { id: string } }>(
    '/initiatives/:id/meeting/schedule',
    { schema: scheduleMeetingSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      if (await isInitiativeFrozen(app.db, initiativeId)) {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      const meetingDate = new Date(request.body.meetingDate);
      if (meetingDate.getTime() <= Date.now()) {
        reply.code(400);
        return { error: 'meeting_date_must_be_in_the_future' };
      }
      if (meetingDate.getTime() > Date.now() + MAX_EVENT_HORIZON_MS) {
        reply.code(400);
        return { error: 'meeting_date_too_far_in_future' };
      }
      const meetingEnd = request.body.meetingEnd ? new Date(request.body.meetingEnd) : null;
      if (meetingEnd && meetingEnd.getTime() <= meetingDate.getTime()) {
        reply.code(400);
        return { error: 'meeting_end_must_be_after_start' };
      }
      const details = eventDetailsFrom(request.body.meetingDetails, request.body.meetingDetailsSealed);
      if ('refusal' in details) {
        reply.code(400);
        return { error: details.refusal };
      }
      if (await sealedUnderOldKey(app.db, request.params.id, 'all', [request.body.meetingDetailsSealed])) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (!details.sealed && details.text !== null && (await plainFormRefused(app.db, request.params.id))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const actorParticipantId = await announcementActorId(request.auth, initiativeId);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) return { refused: stillAllowed } as const;
        const scheduled = await scheduleMeeting(client, initiativeId, meetingDate, details.text, meetingEnd, app.keyManager, details.sealed);
        if (scheduled === SEALED_TEXT_REQUIRED) return { conflict: SEALED_TEXT_REQUIRED } as const;
        if (!scheduled) return null;
        await touchOrganizerActivity(client, initiativeId);
        const post = await insertScheduleAnnouncement(client, initiativeId, MEETING_SCHEDULED_ANNOUNCEMENT, actorParticipantId);
        return { scheduled, post };
      }, { plain: !details.sealed && details.text !== null });
      if (outcome === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome && 'refused' in outcome) {
        reply.code(403);
        return { error: outcome.refused };
      }
      if (outcome && 'conflict' in outcome) {
        reply.code(409);
        return { error: outcome.conflict };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const { scheduled: initiative, post } = outcome;
      await publishAnnouncement(initiativeId, post);
      try {
        await enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind: 'meeting_scheduled' });
      } catch (err) {
        app.log.warn({ err }, 'meeting scheduled but the notification enqueue failed');
      }
      return {
        initiativeId: initiative.id,
        meetingDate: initiative.meetingDate,
        meetingEnd: initiative.meetingEnd,
        meetingDetails: initiative.meetingDetailsEnc
          ? await app.keyManager.unwrapDek(initiative.contentDekRef, initiative.meetingDetailsEnc)
          : null,
        meetingDetailsSealed: initiative.meetingDetailsSealed,
      };
    },
  );

  // Cancelling or completing a meeting posts the organizer's words with the final count, and keeps it in
  // the group's history. Then every reply to the meeting is deleted.
  async function endScheduledMeeting(
    reply: FastifyReply,
    auth: FastifyRequest['auth'],
    initiativeId: string,
    words: LeadWords,
    event: MeetingEvent,
    kind: 'meeting_cancelled' | 'meeting_completed',
  ) {
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      return { error: 'initiative_not_found' };
    }
    if (!initiative.meetingDate) {
      reply.code(400);
      return { error: 'no_meeting_scheduled' };
    }
    if (initiative.frozen || initiative.legalHold) {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }

    const client = await app.db.connect();
    let post;
    try {
      await client.query('begin');
      const held = await client.query<{ frozen: boolean; legal_hold: boolean; close_requested_at: Date | null; status: string; history_sealed_at: Date | null }>(
        'select frozen, legal_hold, close_requested_at, status, history_sealed_at from initiatives where id = $1 for update',
        [initiativeId],
      );
      const gM = held.rows[0];
      if (!gM || gM.frozen || gM.legal_hold || gM.close_requested_at !== null || gM.status === 'closing') {
        await client.query('rollback');
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!words.sealed && gM.history_sealed_at !== null) {
        await client.query('rollback');
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const stillAllowed = await leadWriteRefusal(client, auth, initiativeId);
      if (stillAllowed) {
        await client.query('rollback');
        reply.code(403);
        return { error: stillAllowed };
      }
      await endMeeting(client, initiativeId, app.keyManager);
      await touchOrganizerActivity(client, initiativeId);
      const finalTotals = { committed: await countMeetingCommitments(client, initiativeId), checkedIn: null, tookPart: null };
      await recordParticipation(client, app.keyManager, initiativeId, {
        kind: 'meeting',
        outcome: event,
        endedAt: new Date().toISOString(),
        count: finalTotals.committed,
        secondCount: null,
      });
      await clearMeetingCommitments(client, initiativeId);
      post = await insertPost(client, {
        initiativeId,
        type: 'update',
        content: words.text,
        ...leadWordsKind(words),
        question: null,
        options: null,
        closesAt: null,
        authorType: 'organizer',
        authorParticipantId: null,
        actorParticipantId: await announcementActorId(auth, initiativeId),
        meetingEvent: event,
        finalTotals,
      }, app.keyManager);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }

    const { authorParticipantId: _omit, ...rest } = post;
    void _omit;
    const wirePost = { ...rest, agreeCount: 0, iAgreed: false, hasImage: false };
    try {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wirePost }, 'all');
    } catch (err) {
      app.log.warn({ err }, 'meeting completion committed but a realtime publish failed');
    }
    try {
      await enqueueNotificationDigest(app.notificationQueue, { initiativeId, kind });
    } catch (err) {
      app.log.warn({ err }, 'meeting completion committed but the notification enqueue failed');
    }

    return { post: wirePost };
  }

  app.post<{ Body: LeadWordsBody; Params: { id: string } }>(
    '/initiatives/:id/meeting/cancel',
    { schema: cancelStrikeSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const words = await leadWordsFrom(request.params.id, request.body, 'reason');
      if ('refusal' in words) {
        reply.code(words.refusal === 'update_required' || words.refusal === KEY_NOT_NEWEST ? 409 : 400);
        return { error: words.refusal };
      }
      return endScheduledMeeting(reply, request.auth, initiativeId, words, 'cancelled', 'meeting_cancelled');
    },
  );

  app.post<{ Body: LeadWordsBody; Params: { id: string } }>(
    '/initiatives/:id/meeting/complete',
    { schema: completeStrikeSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const words = await leadWordsFrom(request.params.id, request.body, 'summary');
      if ('refusal' in words) {
        reply.code(words.refusal === 'update_required' || words.refusal === KEY_NOT_NEWEST ? 409 : 400);
        return { error: words.refusal };
      }
      return endScheduledMeeting(reply, request.auth, initiativeId, words, 'completed', 'meeting_completed');
    },
  );

  // A member says they will come to a meeting, or takes it back, before it starts. The group sees the count
  // change at the next five-minute mark, as for a strike.
  async function guardMeetingCommitment(
    request: FastifyRequest,
    reply: FastifyReply,
    initiativeId: string,
  ): Promise<'ok' | 'handled'> {
    if ((await memberParticipantId(app.db, request.auth, initiativeId)) === null) {
      reply.code(403);
      reply.send({ error: 'participant_only' });
      return 'handled';
    }
    const initiative = await findInitiativeById(app.db, initiativeId, app.keyManager);
    if (!initiative) {
      reply.code(404);
      reply.send({ error: 'initiative_not_found' });
      return 'handled';
    }
    if (!initiative.meetingDate) {
      reply.code(400);
      reply.send({ error: 'no_meeting_scheduled' });
      return 'handled';
    }
    if (initiative.meetingDate.getTime() <= Date.now()) {
      reply.code(400);
      reply.send({ error: 'meeting_already_started' });
      return 'handled';
    }
    return 'ok';
  }

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/meeting/commit',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if ((await guardMeetingCommitment(request, reply, initiativeId)) === 'handled') return;

      const subjectId = (await memberParticipantId(app.db, request.auth, initiativeId))!;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const { rows } = await client.query<{ meeting_date: Date | null }>(
          'select meeting_date from initiatives where id = $1',
          [initiativeId],
        );
        const m = rows[0];
        if (!m || !m.meeting_date) return 'no_meeting';
        if (m.meeting_date.getTime() <= Date.now()) return 'started';
        await commitToMeeting(client, initiativeId, subjectId, app.keyManager);
        return 'ok';
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'no_meeting') {
        reply.code(400);
        return { error: 'no_meeting_scheduled' };
      }
      if (outcome === 'started') {
        reply.code(400);
        return { error: 'meeting_already_started' };
      }
      return { committed: true, ...(await shownCount(request, initiativeId, 'meeting')) };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/initiatives/:id/meeting/withdraw',
    { preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      if ((await guardMeetingCommitment(request, reply, initiativeId)) === 'handled') return;

      const subjectId = (await memberParticipantId(app.db, request.auth, initiativeId))!;
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        withdrawFromMeeting(client, subjectId, app.keyManager));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      return { committed: false, ...(await shownCount(request, initiativeId, 'meeting')) };
    },
  );

  // The organizers start a structure test: what to do, plain or sealed in a browser, a date, and a target
  // share of the estimated workforce. It is stored encrypted, and its feed announcement is saved with it.
  app.post<{ Params: { id: string }; Body: { action?: string; actionSealed?: string; date: string; targetPct: number } }>(
    '/initiatives/:id/test/start',
    { schema: startTestSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      if (!policyDescribesNoShortcuts(config.policyVersion)) {
        reply.code(403);
        return { error: 'feature_unavailable' };
      }
      const { action: plainAction, actionSealed } = request.body;
      if (plainAction !== undefined && actionSealed !== undefined) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      if (await sealedUnderOldKey(app.db, request.params.id, 'all', [actionSealed])) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (actionSealed === undefined && (await plainFormRefused(app.db, request.params.id))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const action = actionSealed ?? (plainAction ?? '').trim();
      if (!action) {
        reply.code(400);
        return { error: 'action_required' };
      }
      const date = new Date(request.body.date);
      if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
        reply.code(400);
        return { error: 'test_date_must_be_in_the_future' };
      }
      if (date.getTime() > Date.now() + MAX_TEST_HORIZON_MS) {
        reply.code(400);
        return { error: 'test_date_too_far_in_future' };
      }
      const actorParticipantId = await announcementActorId(request.auth, initiativeId);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) return { refused: stillAllowed } as const;
        const initiative = await findInitiativeById(client, initiativeId, app.keyManager);
        if (!initiative) return null;
        if (!initiative.estimatedUnitSize) return { refused: 'majority_test_needs_workforce', status: 400 } as const;
        if (await readMajorityTest(client, app.keyManager, initiativeId)) return { refused: 'majority_test_active', status: 409 } as const;
        const state: MajorityTestState = {
          action,
          ...(actionSealed !== undefined ? { actionSealed: true as const } : {}),
          date: date.toISOString(),
          targetPct: request.body.targetPct,
          workforceSize: initiative.estimatedUnitSize,
          startedAt: new Date().toISOString(),
        };
        const enc = await app.keyManager.wrapDek(initiative.contentDekRef, JSON.stringify(state));
        await client.query('update initiatives set majority_test_enc = $2 where id = $1', [initiativeId, enc]);
        await client.query('delete from test_commitments where initiative_id = $1', [initiativeId]);
        await touchOrganizerActivity(client, initiativeId);
        const post = await insertScheduleAnnouncement(client, initiativeId, MAJORITY_TEST_STARTED_ANNOUNCEMENT, actorParticipantId);
        return { state, post };
      }, { plain: actionSealed === undefined });
      if (outcome === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      if ('refused' in outcome) {
        reply.code(('status' in outcome ? outcome.status : undefined) ?? 403);
        return { error: outcome.refused };
      }
      await publishAnnouncement(initiativeId, outcome.post);
      const { authorParticipantId: _omit, ...rest } = outcome.post;
      void _omit;
      return { majorityTest: publicTest(outcome.state), post: { ...rest, agreeCount: 0, iAgreed: false, hasImage: false } };
    },
  );

  // A member's private answers about a structure test: that they are in, before the date, and that
  // they took part, after it. An answer counts for everyone else from the next five-minute boundary, and
  // for the member who gave it at once. The totals never show who answered.
  async function answerTest(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
    change: { step: 'commit' | 'tookPart'; value: boolean },
  ) {
    const { id: initiativeId } = request.params;
    const me = await memberParticipantId(app.db, request.auth, initiativeId);
    if (!me) {
      reply.code(403);
      return { error: 'participant_only' };
    }
    if (change.value && !policyDescribesNoShortcuts(config.policyVersion)) {
      reply.code(403);
      return { error: 'feature_unavailable' };
    }
    const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
      const test = await readMajorityTest(client, app.keyManager, initiativeId);
      if (!test) return 'no_test' as const;
      const past = new Date(test.date).getTime() <= Date.now();
      if (change.step === 'commit' && past) return 'test_date_passed' as const;
      if (change.step === 'tookPart' && !past) return 'test_date_not_reached' as const;
      const column = change.step === 'commit' ? 'committed_from' : 'took_part_from';
      const seat = await answerSeat(client, app.keyManager, me);
      if (!seat || seat.initiativeId !== initiativeId) return 'no_test' as const;
      const link = seatLink(seat, 'test');
      if (change.value) {
        await client.query(
          `insert into test_commitments (member_link, confirmed, initiative_id, ${column}) values ($1, $2, $3, $4)
           on conflict (member_link) do update set ${column} = coalesce(test_commitments.${column}, excluded.${column})`,
          [link, seat.confirmed, initiativeId, countsFrom(config.rosterVisibilityWindowMs)],
        );
      } else {
        await client.query(`update test_commitments set ${column} = null where member_link = $1`, [link]);
        await client.query('delete from test_commitments where member_link = $1 and committed_from is null and took_part_from is null', [link]);
      }
      return 'ok' as const;
    });
    if (outcome === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if (outcome !== 'ok') {
      reply.code(400);
      return { error: outcome };
    }
    return change.step === 'commit'
      ? { committed: change.value, ...(await shownCount(request, initiativeId, 'test')) }
      : { tookPart: change.value, ...(await shownCount(request, initiativeId, 'took')) };
  }

  app.post<{ Params: { id: string } }>('/initiatives/:id/test/commit', { preHandler: [requireAuth(config), writeRateLimit] }, (request, reply) =>
    answerTest(request, reply, { step: 'commit', value: true }),
  );
  app.post<{ Params: { id: string } }>('/initiatives/:id/test/withdraw', { preHandler: [requireAuth(config), writeRateLimit] }, (request, reply) =>
    answerTest(request, reply, { step: 'commit', value: false }),
  );
  app.post<{ Params: { id: string }; Body: { tookPart: boolean } }>(
    '/initiatives/:id/test/took-part',
    { schema: tookPartSchema, preHandler: [requireAuth(config), writeRateLimit] },
    (request, reply) => answerTest(request, reply, { step: 'tookPart', value: request.body.tookPart }),
  );

  // Completing or cancelling a structure test posts the organizer's words with the final totals and
  // deletes every answer. Only a completed one is kept in the group's history.
  async function endMajorityTest(reply: FastifyReply, auth: FastifyRequest['auth'], initiativeId: string, words: LeadWords, outcome: 'completed' | 'cancelled') {
    const actorParticipantId = await announcementActorId(auth, initiativeId);
    const result = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
      const stillAllowed = await leadWriteRefusal(client, auth, initiativeId);
      if (stillAllowed) return { refused: stillAllowed } as const;
      const test = await readMajorityTest(client, app.keyManager, initiativeId);
      if (!test) return { refused: 'no_test', status: 400 } as const;
      const totals = await finalTestTotals(client, initiativeId);
      const finalTotals = { committed: totals.committed, checkedIn: null, tookPart: totals.tookPart };
      if (outcome === 'completed') {
        await recordParticipation(client, app.keyManager, initiativeId, {
          kind: 'test',
          outcome,
          endedAt: new Date().toISOString(),
          count: totals.committed,
          secondCount: totals.tookPart,
        });
      }
      await client.query('delete from test_commitments where initiative_id = $1', [initiativeId]);
      await client.query('update initiatives set majority_test_enc = null where id = $1', [initiativeId]);
      await touchOrganizerActivity(client, initiativeId);
      const post = await insertPost(
        client,
        {
          initiativeId,
          type: 'update',
          content: words.text,
          ...leadWordsKind(words),
          question: null,
          options: null,
          closesAt: null,
          authorType: 'organizer',
          authorParticipantId: null,
          actorParticipantId,
          notify: true,
          testEvent: outcome,
          finalTotals,
        },
        app.keyManager,
      );
      return { post };
    }, { plain: !words.sealed });
    if (result === 'plain_refused') {
      reply.code(409);
      return { error: PLAIN_FORM_REFUSED };
    }
    if (result === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if ('refused' in result) {
      reply.code(('status' in result ? result.status : undefined) ?? 403);
      return { error: result.refused };
    }
    const { authorParticipantId: _omit, ...rest } = result.post;
    void _omit;
    const wirePost = { ...rest, agreeCount: 0, iAgreed: false, hasImage: false };
    try {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wirePost }, 'all');
    } catch (err) {
      app.log.warn({ err }, 'majority test ended but the realtime publish failed');
    }
    return { post: wirePost };
  }

  app.post<{ Params: { id: string }; Body: LeadWordsBody }>(
    '/initiatives/:id/test/complete',
    { schema: completeStrikeSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const words = await leadWordsFrom(request.params.id, request.body, 'summary');
      if ('refusal' in words) {
        reply.code(words.refusal === 'update_required' || words.refusal === KEY_NOT_NEWEST ? 409 : 400);
        return { error: words.refusal };
      }
      return endMajorityTest(reply, request.auth, initiativeId, words, 'completed');
    },
  );

  app.post<{ Params: { id: string }; Body: LeadWordsBody }>(
    '/initiatives/:id/test/cancel',
    { schema: cancelStrikeSchema, preHandler: [requireAuth(config), organizerBroadcastRateLimit] },
    async (request, reply) => {
      const { id: initiativeId } = request.params;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const words = await leadWordsFrom(request.params.id, request.body, 'reason');
      if ('refusal' in words) {
        reply.code(words.refusal === 'update_required' || words.refusal === KEY_NOT_NEWEST ? 409 : 400);
        return { error: words.refusal };
      }
      return endMajorityTest(reply, request.auth, initiativeId, words, 'cancelled');
    },
  );
}
