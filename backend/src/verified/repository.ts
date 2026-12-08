// The Verified chat's own meeting, strike and structure test, at most one of each per group. Each event is
// one value encrypted under the content key, with only its kind and creation time plain. Members' answers
// are rows with plain times, stored under each member's keyed fingerprint.
import type { Queryable } from '../noShortcuts/common.js';
import type { CheckinState } from '../checkin/window.js';
import { adoptLegacyAnswer, answerSeat, seatLink, VERIFIED_KINDS, type AnswerKeyManager } from '../participants/answerLink.js';

export type VerifiedEventKind = 'meeting' | 'strike' | 'test';
export const VERIFIED_EVENT_KINDS: readonly VerifiedEventKind[] = ['meeting', 'strike', 'test'];

export interface VerifiedCheckin {
  code: string;
  active: boolean;
  startedAt: string;
  issuedFor: string;
}

export interface VerifiedTimedEvent {
  at: string;
  end: string | null;
  details: string | null;
  detailsSealed?: true;
  checkin?: VerifiedCheckin;
}

export interface VerifiedTestEvent {
  action: string;
  actionSealed?: true;
  date: string;
  targetPct: number;
  workforceSize: number;
  startedAt: string;
}

export type VerifiedEventState = VerifiedTimedEvent | VerifiedTestEvent;

export interface VerifiedEventKeyManager {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
}

export async function readVerifiedEvents(
  db: Queryable,
  km: Pick<VerifiedEventKeyManager, 'unwrapDek'>,
  initiativeId: string,
  dekRef: string,
): Promise<Map<VerifiedEventKind, VerifiedEventState>> {
  const { rows } = await db.query<{ kind: VerifiedEventKind; event_enc: Buffer }>(
    'select kind, event_enc from verified_events where initiative_id = $1',
    [initiativeId],
  );
  const out = new Map<VerifiedEventKind, VerifiedEventState>();
  for (const r of rows) {
    try {
      out.set(r.kind, JSON.parse(await km.unwrapDek(dekRef, r.event_enc)) as VerifiedEventState);
    } catch {
    }
  }
  return out;
}

export async function readVerifiedEvent(
  db: Queryable,
  km: Pick<VerifiedEventKeyManager, 'unwrapDek'>,
  initiativeId: string,
  kind: VerifiedEventKind,
  dekRef: string,
): Promise<VerifiedEventState | null> {
  return (await readVerifiedEvents(db, km, initiativeId, dekRef)).get(kind) ?? null;
}

// Stores an event encrypted under the content key, replacing the one of that kind.
export async function writeVerifiedEvent(
  client: Queryable,
  km: Pick<VerifiedEventKeyManager, 'wrapDek'>,
  initiativeId: string,
  kind: VerifiedEventKind,
  dekRef: string,
  state: VerifiedEventState,
): Promise<void> {
  const enc = await km.wrapDek(dekRef, JSON.stringify(state));
  await client.query(
    `insert into verified_events (initiative_id, kind, event_enc) values ($1, $2, $3)
     on conflict (initiative_id, kind) do update set event_enc = excluded.event_enc`,
    [initiativeId, kind, enc],
  );
}

// Ending an event deletes it, and the members' answers to it with it.
export async function deleteVerifiedEvent(client: Queryable, initiativeId: string, kind: VerifiedEventKind): Promise<void> {
  await client.query('delete from verified_events where initiative_id = $1 and kind = $2', [initiativeId, kind]);
}

// Totals only, each answer counted from its stored time, as of the cutoff given.
export async function countVerifiedAnswers(
  db: Queryable,
  initiativeId: string,
  kind: VerifiedEventKind,
  cutoff: Date,
): Promise<{ committed: number; tookPart: number }> {
  const { rows } = await db.query<{ committed: string; took_part: string }>(
    `select count(*) filter (where committed_from <= $3) as committed, count(*) filter (where took_part_from <= $3) as took_part
       from verified_event_answers where initiative_id = $1 and kind = $2`,
    [initiativeId, kind, cutoff],
  );
  return { committed: Number(rows[0]?.committed ?? 0), tookPart: Number(rows[0]?.took_part ?? 0) };
}

// The final totals when an event ends: every answer and every check-in, whatever its time.
export async function finalVerifiedTotals(
  client: Queryable,
  initiativeId: string,
  kind: VerifiedEventKind,
): Promise<{ committed: number; tookPart: number; checkedIn: number }> {
  const { rows } = await client.query<{ committed: string; took_part: string; checked_in: string }>(
    `select count(committed_from) as committed, count(took_part_from) as took_part, count(checked_in_at) as checked_in
       from verified_event_answers where initiative_id = $1 and kind = $2`,
    [initiativeId, kind],
  );
  return { committed: Number(rows[0]?.committed ?? 0), tookPart: Number(rows[0]?.took_part ?? 0), checkedIn: Number(rows[0]?.checked_in ?? 0) };
}

export async function countVerifiedCheckedIn(db: Queryable, initiativeId: string): Promise<number> {
  const { rows } = await db.query<{ count: string }>(
    `select count(*) as count from verified_event_answers where initiative_id = $1 and kind = 'strike' and checked_in_at is not null`,
    [initiativeId],
  );
  return Number(rows[0]?.count ?? 0);
}

// Records a member's check-in to the verified-only strike, with its time. A second check-in keeps the
// first time.
export async function markVerifiedCheckedIn(client: Queryable, initiativeId: string, participantId: string, km: AnswerKeyManager): Promise<Date> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat || seat.initiativeId !== initiativeId) throw new Error('verified check-in for a member of another group');
  await adoptLegacyAnswer(client, seat, 'verified', 'strike');
  const { rows } = await client.query<{ checked_in_at: Date }>(
    `insert into verified_event_answers (initiative_id, kind, member_link, confirmed, checked_in_at) values ($1, 'strike', $2, $3, now())
     on conflict (initiative_id, kind, member_link)
     do update set checked_in_at = coalesce(verified_event_answers.checked_in_at, excluded.checked_in_at)
     returning checked_in_at`,
    [initiativeId, seatLink(seat, 'verified', 'strike'), seat.confirmed],
  );
  return rows[0]!.checked_in_at;
}

// Moving the strike clears its check-ins, and deletes the rows left with no answer.
export async function clearVerifiedCheckins(client: Queryable, initiativeId: string): Promise<void> {
  await client.query(`update verified_event_answers set checked_in_at = null where initiative_id = $1 and kind = 'strike'`, [initiativeId]);
  await client.query(
    `delete from verified_event_answers where initiative_id = $1 and kind = 'strike'
       and committed_from is null and took_part_from is null and checked_in_at is null`,
    [initiativeId],
  );
}

export function verifiedCheckinState(state: VerifiedTimedEvent): CheckinState {
  return {
    checkinActive: state.checkin?.active ?? false,
    checkinCode: state.checkin?.code ?? null,
    checkinStrikeDate: state.checkin ? new Date(state.checkin.issuedFor) : null,
    strikeDate: new Date(state.at),
    strikeEnd: state.end ? new Date(state.end) : null,
  };
}

export async function ownVerifiedAnswers(
  db: Queryable,
  initiativeId: string,
  participantId: string,
  km: AnswerKeyManager,
): Promise<Map<VerifiedEventKind, { committed: boolean; tookPart: boolean; committedFrom: Date | null; tookPartFrom: Date | null; checkedInAt: Date | null }>> {
  const seat = await answerSeat(db, km, participantId);
  if (!seat) return new Map();
  const { rows } = await db.query<{ kind: VerifiedEventKind; committed_from: Date | null; took_part_from: Date | null; checked_in_at: Date | null }>(
    `select kind, committed_from, took_part_from, checked_in_at from verified_event_answers
      where initiative_id = $1 and (member_link = any($2::text[]) or participant_id = $3)`,
    [initiativeId, VERIFIED_KINDS.map((kind) => seatLink(seat, 'verified', kind)), participantId],
  );
  return new Map(
    rows.map((r) => [
      r.kind,
      { committed: r.committed_from !== null, tookPart: r.took_part_from !== null, committedFrom: r.committed_from, tookPartFrom: r.took_part_from, checkedInAt: r.checked_in_at },
    ]),
  );
}

// Gives or takes back a member's answer. A member's row is deleted once none of their answers is left.
export async function setVerifiedAnswer(
  client: Queryable,
  params: { initiativeId: string; kind: VerifiedEventKind; participantId: string; step: 'committed' | 'tookPart'; value: boolean; countsFrom: Date },
  km: AnswerKeyManager,
): Promise<void> {
  const column = params.step === 'committed' ? 'committed_from' : 'took_part_from';
  const seat = await answerSeat(client, km, params.participantId);
  if (!seat || seat.initiativeId !== params.initiativeId) return;
  await adoptLegacyAnswer(client, seat, 'verified', params.kind);
  const link = seatLink(seat, 'verified', params.kind);
  if (params.value) {
    await client.query(
      `insert into verified_event_answers (initiative_id, kind, member_link, confirmed, ${column}) values ($1, $2, $3, $4, $5)
       on conflict (initiative_id, kind, member_link)
       do update set ${column} = coalesce(verified_event_answers.${column}, excluded.${column})`,
      [params.initiativeId, params.kind, link, seat.confirmed, params.countsFrom],
    );
    return;
  }
  await client.query(
    `update verified_event_answers set ${column} = null where initiative_id = $1 and kind = $2 and member_link = $3`,
    [params.initiativeId, params.kind, link],
  );
  await client.query(
    `delete from verified_event_answers
      where initiative_id = $1 and kind = $2 and member_link = $3 and committed_from is null and took_part_from is null and checked_in_at is null`,
    [params.initiativeId, params.kind, link],
  );
}

export function isTestEvent(state: VerifiedEventState): state is VerifiedTestEvent {
  return typeof (state as VerifiedTestEvent).action === 'string';
}

export function eventMoment(state: VerifiedEventState): string {
  return isTestEvent(state) ? state.date : state.at;
}
