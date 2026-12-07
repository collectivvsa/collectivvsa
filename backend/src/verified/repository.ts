import type { Queryable } from '../noShortcuts/common.js';
import type { CheckinState } from '../checkin/window.js';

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

export async function deleteVerifiedEvent(client: Queryable, initiativeId: string, kind: VerifiedEventKind): Promise<void> {
  await client.query('delete from verified_events where initiative_id = $1 and kind = $2', [initiativeId, kind]);
}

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

export async function markVerifiedCheckedIn(client: Queryable, initiativeId: string, participantId: string): Promise<Date> {
  const { rows } = await client.query<{ checked_in_at: Date }>(
    `insert into verified_event_answers (initiative_id, kind, participant_id, checked_in_at) values ($1, 'strike', $2, now())
     on conflict (initiative_id, kind, participant_id)
     do update set checked_in_at = coalesce(verified_event_answers.checked_in_at, excluded.checked_in_at)
     returning checked_in_at`,
    [initiativeId, participantId],
  );
  return rows[0]!.checked_in_at;
}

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
): Promise<Map<VerifiedEventKind, { committed: boolean; tookPart: boolean; committedFrom: Date | null; tookPartFrom: Date | null; checkedInAt: Date | null }>> {
  const { rows } = await db.query<{ kind: VerifiedEventKind; committed_from: Date | null; took_part_from: Date | null; checked_in_at: Date | null }>(
    'select kind, committed_from, took_part_from, checked_in_at from verified_event_answers where initiative_id = $1 and participant_id = $2',
    [initiativeId, participantId],
  );
  return new Map(
    rows.map((r) => [
      r.kind,
      { committed: r.committed_from !== null, tookPart: r.took_part_from !== null, committedFrom: r.committed_from, tookPartFrom: r.took_part_from, checkedInAt: r.checked_in_at },
    ]),
  );
}

export async function setVerifiedAnswer(
  client: Queryable,
  params: { initiativeId: string; kind: VerifiedEventKind; participantId: string; step: 'committed' | 'tookPart'; value: boolean; countsFrom: Date },
): Promise<void> {
  const column = params.step === 'committed' ? 'committed_from' : 'took_part_from';
  if (params.value) {
    await client.query(
      `insert into verified_event_answers (initiative_id, kind, participant_id, ${column}) values ($1, $2, $3, $4)
       on conflict (initiative_id, kind, participant_id)
       do update set ${column} = coalesce(verified_event_answers.${column}, excluded.${column})`,
      [params.initiativeId, params.kind, params.participantId, params.countsFrom],
    );
    return;
  }
  await client.query(
    `update verified_event_answers set ${column} = null where initiative_id = $1 and kind = $2 and participant_id = $3`,
    [params.initiativeId, params.kind, params.participantId],
  );
  await client.query(
    `delete from verified_event_answers
      where initiative_id = $1 and kind = $2 and participant_id = $3 and committed_from is null and took_part_from is null and checked_in_at is null`,
    [params.initiativeId, params.kind, params.participantId],
  );
}

export function isTestEvent(state: VerifiedEventState): state is VerifiedTestEvent {
  return typeof (state as VerifiedTestEvent).action === 'string';
}

export function eventMoment(state: VerifiedEventState): string {
  return isTestEvent(state) ? state.date : state.at;
}
