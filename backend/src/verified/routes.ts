// The verified-only meeting, strike and structure test, scheduled by the organizers for themselves and the
// members they verified in person. Announcements go only to the Verified chat, and no notification is
// sent.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, isMainOrganizer, leadWriteRefusal } from '../auth/lead.js';
import { memberParticipantId, type MemberAuth } from '../auth/memberSeat.js';
import { canReadVerified } from '../auth/verified.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { ORGANIZER_BROADCAST_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { findInitiativeById, mutateUnlessInitiativeFrozen, touchOrganizerActivity } from '../initiatives/repository.js';
import { MAJORITY_TEST_STARTED_ANNOUNCEMENT, MEETING_SCHEDULED_ANNOUNCEMENT, STRIKE_SCHEDULED_ANNOUNCEMENT } from '../initiatives/routes.js';
import { insertPost, type Post } from '../posts/repository.js';
import {
  FRANKING_VALUE,
  KEY_NOT_NEWEST,
  PLAIN_LIMITS,
  SEALED_DETAILS_MAX,
  SEALED_REASON_MAX,
  SEALED_TEST_ACTION_MAX,
  SEALED_TEXT,
  sealedUnderOldKey,
} from '../posts/sealedText.js';
import { PLAIN_FORM_REFUSED, plainFormRefused } from '../history/plainRefusal.js';
import { MAX_SENT_MENTIONS, SENT_MENTION_PATTERN, sentMentionHandles } from '../posts/mentions.js';
import { publishCommitted, publishRealtimeEvent } from '../realtime/publish.js';
import { contentDekRef, countingCutoff, countsFrom } from '../noShortcuts/common.js';
import { MAX_TEST_ACTION, MAX_TEST_HORIZON_MS } from '../noShortcuts/majorityTest.js';
import { recordParticipation } from '../participation/repository.js';
import { countShiftsOutside, endStrikeShifts, strikeWindowOf, withdrawFromAllShifts } from '../strike/shifts.js';
import { consumeToken } from '../lib/rateLimiter.js';
import { CHECKIN_ROTATE_LIMITS } from '../lib/rateLimits.js';
import { generateCheckinCode } from '../checkin/code.js';
import { generateCheckinQrPngBase64 } from '../checkin/qr.js';
import { isCheckinCodeForThisStrike, isCheckinWindowOpen } from '../checkin/window.js';
import {
  clearVerifiedCheckins,
  countVerifiedAnswers,
  countVerifiedCheckedIn,
  deleteVerifiedEvent,
  eventMoment,
  finalVerifiedTotals,
  isTestEvent,
  ownVerifiedAnswers,
  readVerifiedEvent,
  readVerifiedEvents,
  setVerifiedAnswer,
  verifiedCheckinState,
  VERIFIED_EVENT_KINDS,
  writeVerifiedEvent,
  type VerifiedEventKind,
  type VerifiedEventState,
  type VerifiedTimedEvent,
} from './repository.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_EVENT_HORIZON_MS = 90 * MS_PER_DAY;

const timedSchema = (dateKey: string, endKey: string, detailsKey: string) =>
  ({
    body: {
      type: 'object',
      required: [dateKey],
      additionalProperties: false,
      properties: {
        [dateKey]: { type: 'string', format: 'date-time' },
        [endKey]: { type: 'string', format: 'date-time' },
        [detailsKey]: { type: 'string', maxLength: PLAIN_LIMITS.details },
        [`${detailsKey}Sealed`]: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_DETAILS_MAX },
        checkinEnabled: { type: 'boolean' },
      },
    },
  }) as const;

const testSchema = {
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

const kindParams = {
  type: 'object',
  required: ['id', 'kind'],
  properties: { id: { type: 'string' }, kind: { type: 'string', enum: [...VERIFIED_EVENT_KINDS] } },
} as const;

const endSchema = (key: 'reason' | 'summary') =>
  ({
    params: kindParams,
    body: {
      type: 'object',
      additionalProperties: false,
      properties: {
        [key]: { type: 'string', minLength: 1, maxLength: 2000 },
        [`${key}Sealed`]: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_REASON_MAX },
        mentions: { type: 'array', items: { type: 'string', pattern: SENT_MENTION_PATTERN }, maxItems: MAX_SENT_MENTIONS },
        frankingTag: { type: 'string', pattern: FRANKING_VALUE },
      },
    },
  }) as const;

interface LeadWordsBody {
  reason?: string;
  reasonSealed?: string;
  summary?: string;
  summarySealed?: string;
  mentions?: string[];
  frankingTag?: string;
}

const answerSchema = {
  params: kindParams,
  body: {
    type: 'object',
    minProperties: 1,
    maxProperties: 1,
    additionalProperties: false,
    properties: { committed: { type: 'boolean' }, tookPart: { type: 'boolean' } },
  },
} as const;

export async function registerVerifiedEventRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const broadcastRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'verified-event-broadcast', limits: ORGANIZER_BROADCAST_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'verified-event-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  // Only the organizers and verified members may read or answer, checked on every request. Others are told
  // not found.
  async function readerGate(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply): Promise<string | null> {
    const initiativeId = request.params.id;
    if (!(await canReadVerified(app.db, km, request.auth, initiativeId))) {
      reply.code(404).send({ error: 'not_found' });
      return null;
    }
    const dekRef = await contentDekRef(app.db, initiativeId);
    if (!dekRef) {
      reply.code(404).send({ error: 'not_found' });
      return null;
    }
    return dekRef;
  }

  async function leadGate(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply): Promise<string | null> {
    const refusal = await leadWriteRefusal(app.db, request.auth, request.params.id);
    if (refusal) {
      reply.code(403).send({ error: refusal });
      return null;
    }
    const dekRef = await contentDekRef(app.db, request.params.id);
    if (!dekRef) {
      reply.code(404).send({ error: 'initiative_not_found' });
      return null;
    }
    return dekRef;
  }

  async function leadWordsFrom(
    initiativeId: string,
    body: LeadWordsBody,
    field: 'reason' | 'summary',
  ): Promise<{ text: string; sealed?: { mentionHandles: string[]; frankingTag: string } } | { refusal: string; status: number }> {
    const plain = body[field];
    const sealed = field === 'reason' ? body.reasonSealed : body.summarySealed;
    if ((plain === undefined) === (sealed === undefined)) return { refusal: `${field}_required`, status: 400 };
    if (sealed !== undefined) {
      if (body.frankingTag === undefined) return { refusal: 'update_required', status: 400 };
      if (await sealedUnderOldKey(app.db, initiativeId, 'verified', [sealed])) return { refusal: KEY_NOT_NEWEST, status: 409 };
      return { text: sealed, sealed: { mentionHandles: sentMentionHandles(body.mentions), frankingTag: body.frankingTag } };
    }
    if (body.mentions !== undefined || body.frankingTag !== undefined) return { refusal: 'sealed_text_required', status: 400 };
    if (await plainFormRefused(app.db, initiativeId)) return { refusal: PLAIN_FORM_REFUSED, status: 409 };
    const text = plain!.trim();
    return text ? { text } : { refusal: `${field}_required`, status: 400 };
  }

  const actorOf = async (auth: MemberAuth | undefined, initiativeId: string) =>
    isMainOrganizer(auth, initiativeId) ? null : await memberParticipantId(app.db, auth, initiativeId);

  // A post sent over realtime leaves out its author's member id, and goes only to the Verified chat's
  // audience.
  const wire = (post: Post) => {
    const { authorParticipantId: _omit, ...rest } = post;
    void _omit;
    return { ...rest, agreeCount: 0, iAgreed: false, hasImage: false };
  };
  const announce = async (initiativeId: string, post: Post) => {
    try {
      await publishRealtimeEvent(app.redis, initiativeId, { type: 'post_created', post: wire(post) }, 'verified');
    } catch (err) {
      app.log.warn({ err }, 'verified event committed but its realtime publish failed');
    }
  };

  // What a reader sees: the event, its totals as of the five-minute step, and their own answers. Never the
  // check-in code, and the check-in count only for the organizers.
  function view(
    kind: VerifiedEventKind,
    state: VerifiedEventState,
    counts: { committed: number; tookPart: number },
    mine: { committed: boolean; tookPart: boolean; checkedInAt: Date | null } | undefined,
    strike: { lead: boolean; checkedInCount: number } | null,
  ) {
    const { checkin, ...shown } = state as VerifiedTimedEvent;
    return {
      kind,
      ...(isTestEvent(state) ? state : shown),
      committedCount: counts.committed,
      ...(kind === 'test' ? { tookPartCount: counts.tookPart } : {}),
      ...(strike
        ? {
            checkinActive: checkin ? isCheckinOpenFor(state as VerifiedTimedEvent) : false,
            checkinStarted: checkin !== undefined,
            checkinSession: checkin?.startedAt ?? null,
            ...(strike.lead ? { checkedInCount: strike.checkedInCount } : {}),
          }
        : {}),
      mine: {
        committed: mine?.committed ?? false,
        ...(kind === 'test' ? { tookPart: mine?.tookPart ?? false } : {}),
        ...(kind === 'strike' ? { checkedIn: mine?.checkedInAt != null } : {}),
      },
    };
  }

  function isCheckinOpenFor(state: VerifiedTimedEvent): boolean {
    const s = verifiedCheckinState(state);
    return s.checkinActive && isCheckinWindowOpen(s.strikeDate, s.strikeEnd) && isCheckinCodeForThisStrike(s);
  }

  app.get<{ Params: { id: string } }>('/initiatives/:id/verified/events', { preHandler: requireAuth(config) }, async (request, reply) => {
    const dekRef = await readerGate(request, reply);
    if (!dekRef) return reply;
    const initiativeId = request.params.id;
    const events = await readVerifiedEvents(app.db, km, initiativeId, dekRef);
    const me = await memberParticipantId(app.db, request.auth, initiativeId);
    const mine = me ? await ownVerifiedAnswers(app.db, initiativeId, me, app.keyManager) : new Map();
    const cutoff = countingCutoff(config.rosterVisibilityWindowMs);
    const lead = await isLead(app.db, request.auth, initiativeId);
    const out: Record<string, unknown> = { meeting: null, strike: null, test: null };
    for (const [kind, state] of events) {
      const strike = kind === 'strike' ? { lead, checkedInCount: lead ? await countVerifiedCheckedIn(app.db, initiativeId) : 0 } : null;
      out[kind] = view(kind, state, await countVerifiedAnswers(app.db, initiativeId, kind, cutoff), mine.get(kind), strike);
    }
    return out;
  });

  // Schedules or moves a meeting or strike: details plain or sealed in the browser, never both, and sealed
  // details are never replaced by plain ones. Moving the strike clears its check-ins.
  async function scheduleTimed(
    request: FastifyRequest<{ Params: { id: string }; Body: Record<string, string | boolean | undefined> }>,
    reply: FastifyReply,
    kind: 'meeting' | 'strike',
  ) {
    const dekRef = await leadGate(request, reply);
    if (!dekRef) return reply;
    const initiativeId = request.params.id;
    const body = request.body;
    const at = new Date(String(body[kind === 'meeting' ? 'meetingDate' : 'strikeDate']));
    if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) {
      reply.code(400);
      return { error: `${kind}_date_must_be_in_the_future` };
    }
    if (at.getTime() > Date.now() + MAX_EVENT_HORIZON_MS) {
      reply.code(400);
      return { error: `${kind}_date_too_far_in_future` };
    }
    const endRaw = body[kind === 'meeting' ? 'meetingEnd' : 'strikeEnd'];
    const end = typeof endRaw === 'string' && endRaw ? new Date(endRaw) : null;
    if (end && end.getTime() <= at.getTime()) {
      reply.code(400);
      return { error: `${kind}_end_must_be_after_start` };
    }
    const detailsKey = kind === 'meeting' ? 'meetingDetails' : 'strikeDetails';
    const detailsRaw = body[detailsKey];
    const detailsSealed = body[`${detailsKey}Sealed`];
    if (typeof detailsSealed === 'string') {
      if (detailsRaw !== undefined) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      if (await sealedUnderOldKey(app.db, initiativeId, 'verified', [detailsSealed])) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
    }
    if (typeof detailsSealed !== 'string' && typeof detailsRaw === 'string' && detailsRaw.trim() !== '' && (await plainFormRefused(app.db, initiativeId))) {
      reply.code(409);
      return { error: PLAIN_FORM_REFUSED };
    }
    const details = typeof detailsSealed === 'string' ? detailsSealed : (typeof detailsRaw === 'string' ? detailsRaw.trim() : '') || null;
    const state: VerifiedTimedEvent = {
      at: at.toISOString(),
      end: end ? end.toISOString() : null,
      details,
      ...(typeof detailsSealed === 'string' ? { detailsSealed: true as const } : {}),
    };
    const actor = await actorOf(request.auth, initiativeId);
    const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
      const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
      if (stillAllowed) return { refused: stillAllowed } as const;
      if (kind === 'strike' && (await countShiftsOutside(client, km, initiativeId, 'verified', dekRef, strikeWindowOf(at, end))) > 0) {
        return { conflict: 'shifts_outside_strike' } as const;
      }
      const previous = (await readVerifiedEvent(client, km, initiativeId, kind, dekRef)) as VerifiedTimedEvent | null;
      if (previous?.detailsSealed && state.details !== null && !state.detailsSealed) return { conflict: 'sealed_text_required' } as const;
      if (kind === 'strike' && previous?.checkin) state.checkin = previous.checkin;
      if (kind === 'strike' && previous && previous.at !== state.at) await clearVerifiedCheckins(client, initiativeId);
      await writeVerifiedEvent(client, km, initiativeId, kind, dekRef, state);
      await touchOrganizerActivity(client, initiativeId);
      const post = await insertPost(
        client,
        {
          initiativeId,
          audience: 'verified',
          type: 'update',
          content: kind === 'meeting' ? MEETING_SCHEDULED_ANNOUNCEMENT : STRIKE_SCHEDULED_ANNOUNCEMENT,
          question: null,
          options: null,
          closesAt: null,
          authorType: 'organizer',
          authorParticipantId: null,
          actorParticipantId: actor,
          notify: false,
          automated: true,
        },
        km,
      );
      return { post };
    }, { plain: typeof detailsSealed !== 'string' && typeof detailsRaw === 'string' && detailsRaw.trim() !== '' });
    if (outcome === 'plain_refused') {
      reply.code(409);
      return { error: PLAIN_FORM_REFUSED };
    }
    if (outcome === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    if ('refused' in outcome) {
      reply.code(403);
      return { error: outcome.refused };
    }
    if ('conflict' in outcome) {
      reply.code(409);
      return { error: outcome.conflict };
    }
    await announce(initiativeId, outcome.post);
    return { [kind]: { kind, at: state.at, end: state.end, details: state.details, ...(state.detailsSealed ? { detailsSealed: true } : {}) } };
  }

  app.post<{ Params: { id: string }; Body: Record<string, string | boolean | undefined> }>(
    '/initiatives/:id/verified/meeting/schedule',
    { schema: timedSchema('meetingDate', 'meetingEnd', 'meetingDetails'), preHandler: [requireAuth(config), broadcastRateLimit] },
    (request, reply) => scheduleTimed(request, reply, 'meeting'),
  );
  app.post<{ Params: { id: string }; Body: Record<string, string | boolean | undefined> }>(
    '/initiatives/:id/verified/strike/schedule',
    { schema: timedSchema('strikeDate', 'strikeEnd', 'strikeDetails'), preHandler: [requireAuth(config), broadcastRateLimit] },
    (request, reply) => scheduleTimed(request, reply, 'strike'),
  );

  // Starts a verified-only structure test: its action plain or sealed, and the group's workforce estimate
  // taken at the start.
  app.post<{ Params: { id: string }; Body: { action?: string; actionSealed?: string; date: string; targetPct: number } }>(
    '/initiatives/:id/verified/test/start',
    { schema: testSchema, preHandler: [requireAuth(config), broadcastRateLimit] },
    async (request, reply) => {
      const dekRef = await leadGate(request, reply);
      if (!dekRef) return reply;
      const initiativeId = request.params.id;
      const { action: plainAction, actionSealed } = request.body;
      if (plainAction !== undefined && actionSealed !== undefined) {
        reply.code(400);
        return { error: 'sealed_text_not_allowed' };
      }
      if (await sealedUnderOldKey(app.db, initiativeId, 'verified', [actionSealed])) {
        reply.code(409);
        return { error: KEY_NOT_NEWEST };
      }
      if (actionSealed === undefined && (await plainFormRefused(app.db, initiativeId))) {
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
      const actor = await actorOf(request.auth, initiativeId);
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) return { refused: stillAllowed, status: 403 } as const;
        const initiative = await findInitiativeById(client, initiativeId, km);
        if (!initiative) return { refused: 'initiative_not_found', status: 404 } as const;
        if (!initiative.estimatedUnitSize) return { refused: 'majority_test_needs_workforce', status: 400 } as const;
        if (await readVerifiedEvent(client, km, initiativeId, 'test', dekRef)) return { refused: 'majority_test_active', status: 409 } as const;
        const state = {
          action,
          ...(actionSealed !== undefined ? { actionSealed: true as const } : {}),
          date: date.toISOString(),
          targetPct: request.body.targetPct,
          workforceSize: initiative.estimatedUnitSize,
          startedAt: new Date().toISOString(),
        };
        await writeVerifiedEvent(client, km, initiativeId, 'test', dekRef, state);
        await touchOrganizerActivity(client, initiativeId);
        const post = await insertPost(
          client,
          {
            initiativeId,
            audience: 'verified',
            type: 'update',
            content: MAJORITY_TEST_STARTED_ANNOUNCEMENT,
            question: null,
            options: null,
            closesAt: null,
            authorType: 'organizer',
            authorParticipantId: null,
            actorParticipantId: actor,
            notify: false,
            automated: true,
          },
          km,
        );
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
      if ('refused' in outcome) {
        reply.code(outcome.status ?? 403);
        return { error: outcome.refused };
      }
      await announce(initiativeId, outcome.post);
      return { test: { kind: 'test', ...outcome.state } };
    },
  );

  // Cancelling or completing takes the final totals, records them in the Verified chat's participation
  // history, deletes the event and its answers, and posts the organizer's words to the Verified chat with
  // the totals.
  async function endEvent(
    request: FastifyRequest<{ Params: { id: string; kind: VerifiedEventKind }; Body: LeadWordsBody }>,
    reply: FastifyReply,
    outcome: 'cancelled' | 'completed',
  ) {
    const dekRef = await leadGate(request, reply);
    if (!dekRef) return reply;
    const { id: initiativeId, kind } = request.params;
    const words = await leadWordsFrom(initiativeId, request.body, outcome === 'cancelled' ? 'reason' : 'summary');
    if ('refusal' in words) {
      reply.code(words.status);
      return { error: words.refusal };
    }
    const actor = await actorOf(request.auth, initiativeId);
    const result = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
      const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
      if (stillAllowed) return { refused: stillAllowed, status: 403 } as const;
      const state = await readVerifiedEvent(client, km, initiativeId, kind, dekRef);
      if (!state) return { refused: 'no_event', status: 400 } as const;
      const totals = await finalVerifiedTotals(client, initiativeId, kind);
      const usedCheckin = !isTestEvent(state) && state.checkin !== undefined;
      const shifts = kind === 'strike' ? await endStrikeShifts(client, km, initiativeId, 'verified', dekRef) : [];
      const finalTotals = {
        committed: totals.committed,
        checkedIn: usedCheckin ? totals.checkedIn : null,
        tookPart: kind === 'test' ? totals.tookPart : null,
        ...(shifts.length > 0 ? { shifts } : {}),
      };
      if (kind !== 'test' || outcome === 'completed') {
        await recordParticipation(
          client,
          km,
          initiativeId,
          {
            kind,
            outcome,
            endedAt: new Date().toISOString(),
            count: totals.committed,
            secondCount: kind === 'test' ? totals.tookPart : finalTotals.checkedIn,
          },
          'verified',
        );
      }
      await deleteVerifiedEvent(client, initiativeId, kind);
      await touchOrganizerActivity(client, initiativeId);
      const post = await insertPost(
        client,
        {
          initiativeId,
          audience: 'verified',
          type: 'update',
          content: words.text,
          question: null,
          options: null,
          closesAt: null,
          authorType: 'organizer',
          authorParticipantId: null,
          actorParticipantId: actor,
          notify: false,
          ...(words.sealed ? { textSealed: true, mentionHandles: words.sealed.mentionHandles, frankingTag: words.sealed.frankingTag } : {}),
          ...(kind === 'meeting' ? { meetingEvent: outcome } : kind === 'strike' ? { strikeEvent: outcome } : { testEvent: outcome }),
          finalTotals,
        },
        km,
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
      reply.code(result.status ?? 403);
      return { error: result.refused };
    }
    await announce(initiativeId, result.post);
    return { post: wire(result.post) };
  }

  app.post<{ Params: { id: string; kind: VerifiedEventKind }; Body: LeadWordsBody }>(
    '/initiatives/:id/verified/:kind/cancel',
    { schema: endSchema('reason'), preHandler: [requireAuth(config), broadcastRateLimit] },
    (request, reply) => endEvent(request, reply, 'cancelled'),
  );
  app.post<{ Params: { id: string; kind: VerifiedEventKind }; Body: LeadWordsBody }>(
    '/initiatives/:id/verified/:kind/complete',
    { schema: endSchema('summary'), preHandler: [requireAuth(config), broadcastRateLimit] },
    (request, reply) => endEvent(request, reply, 'completed'),
  );

  // Check-in for the verified-only strike, run by any of the organizers on the strike's own code. Rotating
  // to a fresh code draws on a budget per group.
  const verifiedCheckinBucket = (initiativeId: string) => `ratelimit:verified-checkin-rotate:${initiativeId}`;

  async function checkinLeadGate(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply): Promise<string | null> {
    if (!(await isLead(app.db, request.auth, request.params.id))) {
      reply.code(403).send({ error: 'organizer_only' });
      return null;
    }
    const dekRef = await contentDekRef(app.db, request.params.id);
    if (!dekRef) {
      reply.code(404).send({ error: 'initiative_not_found' });
      return null;
    }
    return dekRef;
  }

  async function changeCheckin(request: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply, how: 'start' | 'rotate' | 'stop') {
    const dekRef = await checkinLeadGate(request, reply);
    if (!dekRef) return reply;
    const initiativeId = request.params.id;
    const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
      if (!(await isLead(client, request.auth, initiativeId))) return { kind: 'revoked' as const };
      const state = (await readVerifiedEvent(client, km, initiativeId, 'strike', dekRef)) as VerifiedTimedEvent | null;
      if (!state) return { kind: 'no_strike' as const };
      if (how === 'stop') {
        if (state.checkin) await writeVerifiedEvent(client, km, initiativeId, 'strike', dekRef, { ...state, checkin: { ...state.checkin, active: false } });
        return { kind: 'stopped' as const };
      }
      if (how === 'rotate') {
        if (!state.checkin || !isCheckinOpenFor(state)) return { kind: 'not_active' as const };
        if (!(await consumeToken(app.redis, verifiedCheckinBucket(initiativeId), CHECKIN_ROTATE_LIMITS))) return { kind: 'rate_limited' as const };
        const code = generateCheckinCode();
        await writeVerifiedEvent(client, km, initiativeId, 'strike', dekRef, { ...state, checkin: { ...state.checkin, code } });
        return { kind: 'code' as const, code };
      }
      if (!isCheckinWindowOpen(new Date(state.at), state.end ? new Date(state.end) : null)) return { kind: 'outside_window' as const };
      if (state.checkin && isCheckinCodeForThisStrike(verifiedCheckinState(state))) {
        if (!state.checkin.active) await writeVerifiedEvent(client, km, initiativeId, 'strike', dekRef, { ...state, checkin: { ...state.checkin, active: true } });
        return { kind: 'code' as const, code: state.checkin.code };
      }
      const code = generateCheckinCode();
      await writeVerifiedEvent(client, km, initiativeId, 'strike', dekRef, {
        ...state,
        checkin: { code, active: true, startedAt: state.checkin?.startedAt ?? new Date().toISOString(), issuedFor: state.at },
      });
      return { kind: 'code' as const, code };
    });
    if (outcome === 'frozen') {
      reply.code(403);
      return { error: 'initiative_frozen' };
    }
    switch (outcome.kind) {
      case 'revoked':
        reply.code(403);
        return { error: 'organizer_only' };
      case 'no_strike':
        reply.code(409);
        return { error: 'no_strike_scheduled' };
      case 'outside_window':
        reply.code(409);
        return { error: 'checkin_window_closed' };
      case 'not_active':
        reply.code(400);
        return { error: 'checkin_not_active' };
      case 'rate_limited':
        reply.code(429);
        return { error: 'too_many_requests' };
      case 'stopped':
        await publishCommitted(app.redis, request.log, request.params.id, { type: 'checkin_code_changed' }, 'lead', 'a verified check-in stop');
        reply.code(204);
        return reply.send();
      case 'code':
        await publishCommitted(app.redis, request.log, request.params.id, { type: 'checkin_code_changed' }, 'lead', 'a verified check-in code');
        return { issued: outcome.code };
    }
  }
  const issued = (result: Awaited<ReturnType<typeof changeCheckin>>): result is { issued: string } =>
    typeof result === 'object' && result !== null && 'issued' in result;

  app.post<{ Params: { id: string } }>('/initiatives/:id/verified/strike/checkin/start', { preHandler: requireAuth(config) }, async (request, reply) => {
    const result = await changeCheckin(request, reply, 'start');
    return issued(result) ? { code: result.issued, qrCodePngBase64: await generateCheckinQrPngBase64(result.issued) } : result;
  });
  app.post<{ Params: { id: string } }>('/initiatives/:id/verified/strike/checkin/rotate', { preHandler: requireAuth(config) }, async (request, reply) => {
    const result = await changeCheckin(request, reply, 'rotate');
    return issued(result) ? { code: result.issued, qrCodePngBase64: await generateCheckinQrPngBase64(result.issued) } : result;
  });
  app.post<{ Params: { id: string } }>('/initiatives/:id/verified/strike/checkin/stop', { preHandler: requireAuth(config) }, (request, reply) =>
    changeCheckin(request, reply, 'stop'),
  );
  app.get<{ Params: { id: string } }>('/initiatives/:id/verified/strike/checkin/code', { preHandler: requireAuth(config) }, async (request, reply) => {
    const dekRef = await checkinLeadGate(request, reply);
    if (!dekRef) return reply;
    const state = (await readVerifiedEvent(app.db, km, request.params.id, 'strike', dekRef)) as VerifiedTimedEvent | null;
    if (!state?.checkin || !isCheckinOpenFor(state)) return { code: null, qrCodePngBase64: null };
    return { code: state.checkin.code, qrCodePngBase64: await generateCheckinQrPngBase64(state.checkin.code) };
  });

  // A reader's own answer, checked again under the group's lock. Taking back a strike commitment also
  // takes the member off that strike's shifts.
  app.post<{ Params: { id: string; kind: VerifiedEventKind }; Body: { committed?: boolean; tookPart?: boolean } }>(
    '/initiatives/:id/verified/:kind/answer',
    { schema: answerSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const dekRef = await readerGate(request, reply);
      if (!dekRef) return reply;
      const { id: initiativeId, kind } = request.params;
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'participant_only' };
      }
      if (request.body.committed === undefined && request.body.tookPart === undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const step: 'committed' | 'tookPart' = request.body.committed !== undefined ? 'committed' : 'tookPart';
      const value = (step === 'committed' ? request.body.committed : request.body.tookPart) === true;
      if (step === 'tookPart' && kind !== 'test') {
        reply.code(400);
        return { error: 'took_part_is_for_a_test' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        if (!(await canReadVerified(client, km, request.auth, initiativeId))) return 'not_found' as const;
        const state = await readVerifiedEvent(client, km, initiativeId, kind, dekRef);
        if (!state) return 'no_event' as const;
        const started = new Date(eventMoment(state)).getTime() <= Date.now();
        if (isTestEvent(state)) {
          if (step === 'committed' && started) return 'test_date_passed' as const;
          if (step === 'tookPart' && !started) return 'test_date_not_reached' as const;
        } else if (started) {
          return `${kind}_already_started` as const;
        }
        await setVerifiedAnswer(client, { initiativeId, kind, participantId: me, step, value, countsFrom: countsFrom(config.rosterVisibilityWindowMs) }, app.keyManager);
        if (kind === 'strike' && step === 'committed' && !value) await withdrawFromAllShifts(client, initiativeId, 'verified', me, app.keyManager);
        return 'ok' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'not_found') {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (outcome !== 'ok') {
        reply.code(400);
        return { error: outcome };
      }
      const counts = await countVerifiedAnswers(app.db, initiativeId, kind, countingCutoff(config.rosterVisibilityWindowMs));
      return { [step]: value, count: step === 'committed' ? counts.committed : counts.tookPart };
    },
  );
}
