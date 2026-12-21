// Shifts for a scheduled strike and members' sign-ups. A shift's times and note are one value encrypted
// under the content key. A sign-up is stored under the member's keyed fingerprint for that shift, shown to
// others only as totals, and goes with the shift when the strike ends.
import type { Pool, PoolClient } from 'pg';
import { answerSeat, seatLink, type AnswerKeyManager } from '../participants/answerLink.js';

type Queryable = Pool | PoolClient;

export type ShiftScope = 'group' | 'verified';
export const SHIFT_SCOPES: readonly ShiftScope[] = ['group', 'verified'];

export const MAX_SHIFTS_PER_STRIKE = 24;
export const MAX_SHIFT_NOTE = 100;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface StrikeWindow {
  start: Date;
  end: Date;
}

export function strikeWindowOf(start: Date, end: Date | null): StrikeWindow {
  return { start, end: end ?? new Date(start.getTime() + DAY_MS) };
}

export function shiftFits(shift: { startsAt: string; endsAt: string }, window: StrikeWindow): boolean {
  const start = new Date(shift.startsAt);
  const end = new Date(shift.endsAt);
  return start < end && start >= window.start && end <= window.end;
}

export function shiftCanBeAdded(shift: { startsAt: string; endsAt: string }, window: StrikeWindow, now = Date.now()): boolean {
  return shiftFits(shift, window) && new Date(shift.startsAt).getTime() > now;
}

export interface ShiftDetails {
  startsAt: string;
  endsAt: string;
  note: string | null;
  noteSealed?: true;
}

export interface StrikeShift extends ShiftDetails {
  id: string;
  scope: ShiftScope;
}

export interface ShiftFinalTotal {
  startsAt: string;
  endsAt: string;
  signedUp: number;
  note?: string | null;
  noteSealed?: true;
}

export interface ShiftKeyManager {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
}

async function decode(km: Pick<ShiftKeyManager, 'unwrapDek'>, dekRef: string, enc: Buffer): Promise<ShiftDetails | null> {
  try {
    const parsed = JSON.parse(await km.unwrapDek(dekRef, enc)) as Partial<ShiftDetails>;
    if (typeof parsed.startsAt !== 'string' || typeof parsed.endsAt !== 'string') return null;
    const note = typeof parsed.note === 'string' ? parsed.note : null;
    return { startsAt: parsed.startsAt, endsAt: parsed.endsAt, note, ...(note !== null && parsed.noteSealed === true ? { noteSealed: true as const } : {}) };
  } catch {
    return null;
  }
}

export async function listShifts(
  db: Queryable,
  km: Pick<ShiftKeyManager, 'unwrapDek'>,
  initiativeId: string,
  scope: ShiftScope,
  dekRef: string,
): Promise<StrikeShift[]> {
  const { rows } = await db.query<{ id: string; shift_enc: Buffer }>(
    'select id, shift_enc from strike_shifts where initiative_id = $1 and scope = $2',
    [initiativeId, scope],
  );
  const shifts: StrikeShift[] = [];
  for (const row of rows) {
    const details = await decode(km, dekRef, row.shift_enc);
    if (details) shifts.push({ id: row.id, scope, ...details });
  }
  return shifts.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.endsAt.localeCompare(b.endsAt) || a.id.localeCompare(b.id));
}

// Counts the shifts a moved strike would leave outside its new time, so the move can be refused.
export async function countShiftsOutside(
  db: Queryable,
  km: Pick<ShiftKeyManager, 'unwrapDek'>,
  initiativeId: string,
  scope: ShiftScope,
  dekRef: string,
  window: StrikeWindow,
): Promise<number> {
  const shifts = await listShifts(db, km, initiativeId, scope, dekRef);
  return shifts.filter((s) => !shiftFits(s, window)).length;
}

export async function findShift(
  db: Queryable,
  km: Pick<ShiftKeyManager, 'unwrapDek'>,
  shiftId: string,
): Promise<(StrikeShift & { initiativeId: string }) | null> {
  if (!/^[0-9a-f-]{36}$/i.test(shiftId)) return null;
  const { rows } = await db.query<{ id: string; initiative_id: string; scope: ShiftScope; shift_enc: Buffer; content_dek_ref: string }>(
    `select s.id, s.initiative_id, s.scope, s.shift_enc, i.content_dek_ref
       from strike_shifts s join initiatives i on i.id = s.initiative_id where s.id = $1`,
    [shiftId],
  );
  const row = rows[0];
  if (!row) return null;
  const details = await decode(km, row.content_dek_ref, row.shift_enc);
  return details ? { id: row.id, initiativeId: row.initiative_id, scope: row.scope, ...details } : null;
}

export async function countShifts(db: Queryable, initiativeId: string, scope: ShiftScope): Promise<number> {
  const { rows } = await db.query<{ n: number }>('select count(*)::int as n from strike_shifts where initiative_id = $1 and scope = $2', [
    initiativeId,
    scope,
  ]);
  return rows[0]?.n ?? 0;
}

// Stores a shift's times and note as one value encrypted under the content key.
export async function insertShift(
  db: Queryable,
  km: Pick<ShiftKeyManager, 'wrapDek'>,
  params: { initiativeId: string; scope: ShiftScope; dekRef: string; details: ShiftDetails },
): Promise<string> {
  const enc = await km.wrapDek(params.dekRef, JSON.stringify(params.details));
  const { rows } = await db.query<{ id: string }>(
    'insert into strike_shifts (initiative_id, scope, shift_enc) values ($1, $2, $3) returning id',
    [params.initiativeId, params.scope, enc],
  );
  return rows[0]!.id;
}

export async function deleteShift(db: Queryable, shiftId: string): Promise<void> {
  await db.query('delete from strike_shifts where id = $1', [shiftId]);
}

export async function signUpForShift(
  db: Queryable,
  params: { shiftId: string; initiativeId: string; participantId: string },
  km: AnswerKeyManager,
): Promise<void> {
  const seat = await answerSeat(db, km, params.participantId);
  if (!seat || seat.initiativeId !== params.initiativeId) return;
  await db.query(
    `insert into strike_shift_signups (shift_id, initiative_id, member_link, confirmed) values ($1, $2, $3, $4)
     on conflict (shift_id, member_link) do nothing`,
    [params.shiftId, params.initiativeId, seatLink(seat, 'shift', params.shiftId), seat.confirmed],
  );
}

export async function withdrawFromShift(db: Queryable, params: { shiftId: string; participantId: string }, km: AnswerKeyManager): Promise<void> {
  const seat = await answerSeat(db, km, params.participantId);
  if (!seat) return;
  await db.query('delete from strike_shift_signups where shift_id = $1 and member_link = $2', [params.shiftId, seatLink(seat, 'shift', params.shiftId)]);
}

async function scopeLinks(db: Queryable, km: AnswerKeyManager, initiativeId: string, scope: ShiftScope, participantId: string): Promise<string[]> {
  const seat = await answerSeat(db, km, participantId);
  if (!seat || seat.initiativeId !== initiativeId) return [];
  const { rows } = await db.query<{ id: string }>('select id from strike_shifts where initiative_id = $1 and scope = $2', [initiativeId, scope]);
  return rows.map((r) => seatLink(seat, 'shift', r.id));
}

// Takes a member off every shift of one strike, when they take back their commitment to it.
export async function withdrawFromAllShifts(
  db: Queryable,
  initiativeId: string,
  scope: ShiftScope,
  participantId: string,
  km: AnswerKeyManager,
): Promise<void> {
  await db.query(
    `delete from strike_shift_signups g using strike_shifts s
      where s.id = g.shift_id and s.initiative_id = $1 and s.scope = $2
        and g.member_link = any($3::text[])`,
    [initiativeId, scope, await scopeLinks(db, km, initiativeId, scope, participantId)],
  );
}

// Totals per shift: how many signed up and how many of them are confirmed members. No names.
export async function shiftTotals(
  db: Queryable,
  initiativeId: string,
  scope: ShiftScope,
  asOf: Date | null,
): Promise<Record<string, { all: number; confirmed: number }>> {
  const { rows } = await db.query<{ shift_id: string; all: number; confirmed: number }>(
    `select g.shift_id, count(*)::int as all, (count(*) filter (where g.confirmed))::int as confirmed
       from strike_shift_signups g
       join strike_shifts s on s.id = g.shift_id
      where s.initiative_id = $1 and s.scope = $2
        and ($3::timestamptz is null or g.signed_up_at < $3)
      group by g.shift_id`,
    [initiativeId, scope, asOf],
  );
  return Object.fromEntries(rows.map((r) => [r.shift_id, { all: r.all, confirmed: r.confirmed }]));
}

// The shifts one member signed up for, for that member's own view.
export async function ownShiftIds(
  db: Queryable,
  initiativeId: string,
  scope: ShiftScope,
  participantId: string,
  km: AnswerKeyManager,
): Promise<Set<string>> {
  const { rows } = await db.query<{ shift_id: string }>(
    `select g.shift_id from strike_shift_signups g join strike_shifts s on s.id = g.shift_id
      where s.initiative_id = $1 and s.scope = $2 and g.member_link = any($3::text[])`,
    [initiativeId, scope, await scopeLinks(db, km, initiativeId, scope, participantId)],
  );
  return new Set(rows.map((r) => r.shift_id));
}

export async function ownShiftSignups(
  db: Queryable,
  initiativeId: string,
  scope: ShiftScope,
  participantId: string,
  km: AnswerKeyManager,
): Promise<Map<string, { signedUpAt: Date; confirmed: boolean }>> {
  const { rows } = await db.query<{ shift_id: string; signed_up_at: Date; confirmed: boolean }>(
    `select g.shift_id, g.signed_up_at, g.confirmed from strike_shift_signups g join strike_shifts s on s.id = g.shift_id
      where s.initiative_id = $1 and s.scope = $2 and g.member_link = any($3::text[])`,
    [initiativeId, scope, await scopeLinks(db, km, initiativeId, scope, participantId)],
  );
  return new Map(rows.map((r) => [r.shift_id, { signedUpAt: r.signed_up_at, confirmed: r.confirmed }]));
}

// When a strike ends, each shift's times and total are taken, then its shifts and sign-ups are deleted.
export async function endStrikeShifts(
  client: PoolClient,
  km: Pick<ShiftKeyManager, 'unwrapDek'>,
  initiativeId: string,
  scope: ShiftScope,
  dekRef: string,
): Promise<ShiftFinalTotal[]> {
  const shifts = await listShifts(client, km, initiativeId, scope, dekRef);
  const totals = await shiftTotals(client, initiativeId, scope, null);
  await client.query('delete from strike_shifts where initiative_id = $1 and scope = $2', [initiativeId, scope]);
  return shifts.map((s) => ({ startsAt: s.startsAt, endsAt: s.endsAt, signedUp: totals[s.id]?.all ?? 0 }));
}
