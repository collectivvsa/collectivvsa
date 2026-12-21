// Strike shift routes. The group strike's shifts are read by every member, a verified-only strike's only
// by the Verified chat's readers. The organizers add and remove shifts, and members sign up and withdraw.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { isLead, leadWriteRefusal, memberWriteRefusal } from '../auth/lead.js';
import { memberParticipantId } from '../auth/memberSeat.js';
import { canReadVerified } from '../auth/verified.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { findInitiativeById, mutateUnlessInitiativeFrozen, readJoiningSettings, touchOrganizerActivity } from '../initiatives/repository.js';
import type { PoolClient } from 'pg';
import { commitToStrike } from '../initiatives/repository.js';
import { contentDekRef, countsFrom } from '../noShortcuts/common.js';
import { readVerifiedEvent, setVerifiedAnswer, type VerifiedTimedEvent } from '../verified/repository.js';
import { countsAreSplit, shiftsSnapshot, snapshotMark, splitCount, type SplitCount } from '../vouch/counts.js';
import { msUntilNextRosterMark } from '../participants/repository.js';
import {
  countShifts,
  deleteShift,
  findShift,
  insertShift,
  listShifts,
  MAX_SHIFT_NOTE,
  MAX_SHIFTS_PER_STRIKE,
  ownShiftSignups,
  SHIFT_SCOPES,
  shiftCanBeAdded,
  shiftTotals,
  signUpForShift,
  strikeWindowOf,
  type StrikeWindow,
  withdrawFromShift,
  type ShiftScope,
} from './shifts.js';
import { SEALED_SHIFT_NOTE_MAX, SEALED_TEXT, KEY_NOT_NEWEST, sealedUnderOldKey } from '../posts/sealedText.js';
import { PLAIN_FORM_REFUSED, plainFormRefused } from '../history/plainRefusal.js';

const scopeQuery = {
  type: 'object',
  properties: { scope: { type: 'string', enum: [...SHIFT_SCOPES] } },
} as const;

const createSchema = {
  params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
  body: {
    type: 'object',
    required: ['scope', 'startsAt', 'endsAt'],
    additionalProperties: false,
    properties: {
      scope: { type: 'string', enum: [...SHIFT_SCOPES] },
      startsAt: { type: 'string', format: 'date-time' },
      endsAt: { type: 'string', format: 'date-time' },
      note: { type: 'string', maxLength: MAX_SHIFT_NOTE },
      noteSealed: { type: 'string', pattern: SEALED_TEXT, maxLength: SEALED_SHIFT_NOTE_MAX },
    },
  },
} as const;

const shiftParams = { type: 'object', required: ['shiftId'], properties: { shiftId: { type: 'string' } } } as const;

export interface WireShift {
  id: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  noteSealed?: true;
  count: number;
  split?: SplitCount;
  mine: boolean;
  mineAdded?: true;
  started: boolean;
}

export async function registerStrikeShiftRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const km = app.keyManager;
  const writeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'strike-shift-write', limits: WRITE_LIMITS, identify: (request) => request.auth?.subjectId ?? null },
  ]);

  async function strikeWindow(db: PoolClient | FastifyInstance['db'], initiativeId: string, scope: ShiftScope, dekRef: string): Promise<StrikeWindow | null> {
    if (scope === 'group') {
      const initiative = await findInitiativeById(db, initiativeId, km);
      if (!initiative || initiative.status !== 'strike_scheduled' || !initiative.strikeDate) return null;
      return strikeWindowOf(initiative.strikeDate, initiative.strikeEnd ?? null);
    }
    const event = (await readVerifiedEvent(db, km, initiativeId, 'strike', dekRef)) as VerifiedTimedEvent | null;
    if (!event) return null;
    return strikeWindowOf(new Date(event.at), event.end ? new Date(event.end) : null);
  }

  // A verified-only strike's shifts answer not found to anyone outside the Verified chat.
  async function readerGate(request: FastifyRequest, reply: FastifyReply, initiativeId: string, scope: ShiftScope): Promise<string | null> {
    const member = await memberParticipantId(app.db, request.auth, initiativeId);
    const allowed = member !== null && (scope === 'group' || (await canReadVerified(app.db, km, request.auth, initiativeId)));
    if (!allowed) {
      reply.code(scope === 'verified' ? 404 : 403).send({ error: scope === 'verified' ? 'not_found' : 'participant_only' });
      return null;
    }
    const dekRef = await contentDekRef(app.db, initiativeId);
    if (!dekRef) {
      reply.code(404).send({ error: 'initiative_not_found' });
      return null;
    }
    return dekRef;
  }

  // Each shift with its total and the reader's own sign-ups. Totals are five-minute snapshots in every
  // group, with the reader's own new sign-ups added for them alone. Nobody is told who signed up.
  app.get<{ Params: { id: string }; Querystring: { scope?: ShiftScope } }>(
    '/initiatives/:id/strike/shifts',
    { schema: { querystring: scopeQuery }, preHandler: requireAuth(config) },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const scope = request.query.scope ?? 'group';
      const dekRef = await readerGate(request, reply, initiativeId, scope);
      if (!dekRef) return reply;
      const window = await strikeWindow(app.db, initiativeId, scope, dekRef);
      const lead = await isLead(app.db, request.auth, initiativeId);
      if (!window) return { shifts: [], canManage: lead };
      const [shifts, split] = await Promise.all([
        listShifts(app.db, km, initiativeId, scope, dekRef),
        countsAreSplit(app.db, app.redis, initiativeId, (await readJoiningSettings(app.db, initiativeId, km))?.codeIsEnough === true),
      ]);
      const totals = await shiftsSnapshot(app.redis, initiativeId, scope, config.rosterVisibilityWindowMs, (asOf) => shiftTotals(app.db, initiativeId, scope, asOf));
      const mark = snapshotMark(config.rosterVisibilityWindowMs);
      const me = await memberParticipantId(app.db, request.auth, initiativeId);
      const own = me ? await ownShiftSignups(app.db, initiativeId, scope, me, app.keyManager) : new Map<string, { signedUpAt: Date; confirmed: boolean }>();
      const mine = new Set(own.keys());
      const now = Date.now();
      const wire: WireShift[] = shifts.map((s) => {
        const base = totals[s.id] ?? { all: 0, confirmed: 0 };
        const mineRow = own.get(s.id);
        const added = Boolean(mineRow && mark.asOf && mineRow.signedUpAt >= mark.asOf);
        const t = added && mineRow ? { all: base.all + 1, confirmed: base.confirmed + (mineRow.confirmed ? 1 : 0) } : base;
        return {
          id: s.id,
          startsAt: s.startsAt,
          endsAt: s.endsAt,
          note: s.note,
          ...(s.noteSealed ? { noteSealed: true as const } : {}),
          count: t.all,
          ...(split ? { split: splitCount(t.all, t.confirmed) } : {}),
          mine: mine.has(s.id),
          ...(added ? { mineAdded: true as const } : {}),
          started: new Date(s.startsAt).getTime() <= now,
        };
      });
      return { shifts: wire, canManage: lead, countsAsOf: mark.asOf ? mark.asOf.toISOString() : null, nextMarkInMs: msUntilNextRosterMark(config.rosterVisibilityWindowMs) };
    },
  );

  // One of the organizers adds a shift inside the strike, before it starts, with its note plain or sealed,
  // never both.
  app.post<{ Params: { id: string }; Body: { scope: ShiftScope; startsAt: string; endsAt: string; note?: string; noteSealed?: string } }>(
    '/initiatives/:id/strike/shifts',
    { schema: createSchema, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const initiativeId = request.params.id;
      const { scope, startsAt, endsAt } = request.body;
      const dekRef = await readerGate(request, reply, initiativeId, scope);
      if (!dekRef) return reply;
      const refusal = await leadWriteRefusal(app.db, request.auth, initiativeId);
      if (refusal) {
        reply.code(403);
        return { error: refusal };
      }
      const { noteSealed } = request.body;
      if (noteSealed !== undefined) {
        if (request.body.note !== undefined) {
          reply.code(400);
          return { error: 'sealed_text_not_allowed' };
        }
        if (await sealedUnderOldKey(app.db, initiativeId, scope === 'verified' ? 'verified' : 'all', [noteSealed])) {
          reply.code(409);
          return { error: KEY_NOT_NEWEST };
        }
      }
      if (noteSealed === undefined && (request.body.note?.trim() || null) !== null && (await plainFormRefused(app.db, initiativeId))) {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      const note = noteSealed ?? (request.body.note?.trim() || null);
      const window = await strikeWindow(app.db, initiativeId, scope, dekRef);
      if (!window) {
        reply.code(400);
        return { error: 'no_strike_scheduled' };
      }
      const start = new Date(startsAt);
      const end = new Date(endsAt);
      const details = { startsAt: start.toISOString(), endsAt: end.toISOString() };
      if (!shiftCanBeAdded(details, window)) {
        reply.code(400);
        return { error: 'shift_outside_strike' };
      }
      const result = await mutateUnlessInitiativeFrozen(app.db, initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, initiativeId);
        if (stillAllowed) return { refused: stillAllowed, status: 403 } as const;
        const now = await strikeWindow(client, initiativeId, scope, dekRef);
        if (!now) return { refused: 'no_strike_scheduled', status: 400 } as const;
        if (!shiftCanBeAdded(details, now)) return { refused: 'shift_outside_strike', status: 400 } as const;
        if ((await countShifts(client, initiativeId, scope)) >= MAX_SHIFTS_PER_STRIKE) return { refused: 'too_many_shifts', status: 400 } as const;
        const id = await insertShift(client, km, {
          initiativeId,
          scope,
          dekRef,
          details: { ...details, note, ...(noteSealed !== undefined ? { noteSealed: true as const } : {}) },
        });
        await touchOrganizerActivity(client, initiativeId);
        return { id } as const;
      }, { plain: noteSealed === undefined && (request.body.note?.trim() || null) !== null });
      if (result === 'plain_refused') {
        reply.code(409);
        return { error: PLAIN_FORM_REFUSED };
      }
      if (result === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!('id' in result)) {
        reply.code(result.status);
        return { error: result.refused };
      }
      reply.code(201);
      return { id: result.id };
    },
  );

  async function commitIfOpen(client: PoolClient, initiativeId: string, scope: ShiftScope, participantId: string): Promise<boolean> {
    if (scope === 'group') {
      const initiative = await findInitiativeById(client, initiativeId, km);
      if (!initiative || initiative.status !== 'strike_scheduled' || !initiative.strikeDate || initiative.strikeDate.getTime() <= Date.now()) return false;
      await commitToStrike(client, initiativeId, participantId, km);
      return true;
    }
    const dekRef = await contentDekRef(client, initiativeId);
    const event = dekRef ? ((await readVerifiedEvent(client, km, initiativeId, 'strike', dekRef)) as VerifiedTimedEvent | null) : null;
    if (!event || new Date(event.at).getTime() <= Date.now()) return false;
    await setVerifiedAnswer(client, { initiativeId, kind: 'strike', participantId, step: 'committed', value: true, countsFrom: countsFrom(config.rosterVisibilityWindowMs) }, km);
    return true;
  }

  async function shiftGate(request: FastifyRequest<{ Params: { shiftId: string } }>, reply: FastifyReply) {
    const shift = await findShift(app.db, km, request.params.shiftId);
    if (!shift || request.auth?.initiativeId !== shift.initiativeId) {
      reply.code(404).send({ error: 'shift_not_found' });
      return null;
    }
    const dekRef = await readerGate(request, reply, shift.initiativeId, shift.scope);
    if (!dekRef) return null;
    return shift;
  }

  // One of the organizers removes a shift, and its sign-ups go with it.
  app.post<{ Params: { shiftId: string } }>(
    '/strike/shifts/:shiftId/remove',
    { schema: { params: shiftParams }, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const shift = await shiftGate(request, reply);
      if (!shift) return reply;
      const result = await mutateUnlessInitiativeFrozen(app.db, shift.initiativeId, async (client) => {
        const stillAllowed = await leadWriteRefusal(client, request.auth, shift.initiativeId);
        if (stillAllowed) return { refused: stillAllowed } as const;
        await deleteShift(client, shift.id);
        await touchOrganizerActivity(client, shift.initiativeId);
        return { ok: true } as const;
      });
      if (result === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in result) {
        reply.code(403);
        return { error: result.refused };
      }
      return {};
    },
  );

  // A member signs up until the shift starts, which also commits them to its strike if that has not
  // started.
  app.post<{ Params: { shiftId: string } }>(
    '/strike/shifts/:shiftId/signup',
    { schema: { params: shiftParams }, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const shift = await shiftGate(request, reply);
      if (!shift) return reply;
      const me = await memberParticipantId(app.db, request.auth, shift.initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'participant_only' };
      }
      const muted = await memberWriteRefusal(app.db, request.auth, shift.initiativeId);
      if (muted) {
        reply.code(403);
        return { error: muted };
      }
      if (new Date(shift.startsAt).getTime() <= Date.now()) {
        reply.code(400);
        return { error: 'shift_started' };
      }
      const result = await mutateUnlessInitiativeFrozen(app.db, shift.initiativeId, async (client) => {
        const { rows } = await client.query('select 1 from strike_shifts where id = $1', [shift.id]);
        if (rows.length === 0) return { refused: 'shift_not_found', status: 404 } as const;
        const stillMuted = await memberWriteRefusal(client, request.auth, shift.initiativeId);
        if (stillMuted) return { refused: stillMuted, status: 403 } as const;
        await signUpForShift(client, { shiftId: shift.id, initiativeId: shift.initiativeId, participantId: me }, app.keyManager);
        const committed = await commitIfOpen(client, shift.initiativeId, shift.scope, me);
        return { committed } as const;
      });
      if (result === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if ('refused' in result) {
        reply.code(result.status ?? 404);
        return { error: result.refused };
      }
      return { committed: result.committed };
    },
  );

  // A member takes back a sign-up at any time, unless the group is frozen, under a legal hold or closing.
  app.post<{ Params: { shiftId: string } }>(
    '/strike/shifts/:shiftId/withdraw',
    { schema: { params: shiftParams }, preHandler: [requireAuth(config), writeRateLimit] },
    async (request, reply) => {
      const shift = await shiftGate(request, reply);
      if (!shift) return reply;
      const me = await memberParticipantId(app.db, request.auth, shift.initiativeId);
      if (!me) {
        reply.code(403);
        return { error: 'participant_only' };
      }
      const result = await mutateUnlessInitiativeFrozen(app.db, shift.initiativeId, async (client) => {
        await withdrawFromShift(client, { shiftId: shift.id, participantId: me }, app.keyManager);
        return { ok: true } as const;
      });
      if (result === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      return {};
    },
  );
}
