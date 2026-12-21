// Every group's counts move only in five-minute snapshots held in Redis, each counting what happened before
// the last mark, the cut-off of the member lists. Where a group takes code-only joins, each count also shows
// its confirmed part.
import type { Pool, PoolClient } from 'pg';
import type { Redis } from 'ioredis';
import { answerSeat, seatLink, type AnswerKeyManager } from '../participants/answerLink.js';

type Queryable = Pool | PoolClient;

export interface SnapshotKeyManager {
  unwrapDek(dekRef: string, enc: Buffer): Promise<string>;
}

export const SNAPSHOT_WINDOW_MS = 5 * 60 * 1000;
const SMALL = 5;

export interface SplitCount {
  all: number;
  confirmed: number | null;
  confirmedUnder5: boolean;
}

export interface CountSnapshot {
  members: SplitCount;
  pledges: SplitCount;
  strike: SplitCount;
  meeting: SplitCount;
  checkins: SplitCount;
  test: SplitCount;
  testTookPart: SplitCount;
}

export interface RawPair {
  all: number;
  confirmed: number;
}

export interface RawCounts {
  members: RawPair;
  pledges: RawPair;
  strike: RawPair;
  meeting: RawPair;
  checkins: RawPair;
  test: RawPair;
  took: RawPair;
}
export type CountKind = keyof RawCounts;
export const COUNT_KINDS: readonly CountKind[] = ['members', 'pledges', 'strike', 'meeting', 'checkins', 'test', 'took'];

export type OwnAdds = Partial<Record<CountKind, { confirmed: boolean }>>;

export function shownCounts(raw: RawCounts, own: OwnAdds): CountSnapshot {
  const pair = (kind: CountKind) => {
    const add = own[kind];
    return splitCount(raw[kind].all + (add ? 1 : 0), raw[kind].confirmed + (add?.confirmed ? 1 : 0));
  };
  return {
    members: pair('members'),
    pledges: pair('pledges'),
    strike: pair('strike'),
    meeting: pair('meeting'),
    checkins: pair('checkins'),
    test: pair('test'),
    testTookPart: pair('took'),
  };
}

// Below five in all, the confirmed part is left out. Below five confirmed, it is sent only as fewer than
// five.
export function splitCount(all: number, confirmed: number): SplitCount {
  if (all < SMALL) return { all, confirmed: null, confirmedUnder5: false };
  if (confirmed < SMALL) return { all, confirmed: null, confirmedUnder5: true };
  return { all, confirmed, confirmedUnder5: false };
}

export function snapshotWindow(now: number = Date.now()): number {
  return Math.floor(now / SNAPSHOT_WINDOW_MS);
}

export function snapshotMark(windowMs: number, now: number = Date.now()): { asOf: Date | null; suffix: string | null; ttlMs: number } {
  if (windowMs <= 0) return { asOf: null, suffix: null, ttlMs: 0 };
  const asOf = new Date(Math.floor(now / windowMs) * windowMs);
  return { asOf, suffix: `m${asOf.getTime()}`, ttlMs: windowMs + 60_000 };
}

const snapshotKey = (initiativeId: string, suffix: string) => `counts:${initiativeId}:${suffix}`;
const splitKey = (initiativeId: string, window: number) => `counts:${initiativeId}:split:${window}`;

// A group's counts are split while it takes code-only joins, and afterwards while any member is still
// unconfirmed.
export async function countsAreSplit(
  db: Queryable,
  redis: Redis,
  initiativeId: string,
  codeIsEnough: boolean,
  now: number = Date.now(),
): Promise<boolean> {
  if (codeIsEnough) return true;
  const key = splitKey(initiativeId, snapshotWindow(now));
  if ((await redis.get(key)) === '1') return true;
  const { rows } = await db.query<{ unconfirmed: boolean }>(
    'select exists (select 1 from participants where initiative_id = $1 and not confirmed) as unconfirmed',
    [initiativeId],
  );
  const split = rows[0]?.unconfirmed === true;
  if (split) await redis.set(key, '1', 'PX', SNAPSHOT_WINDOW_MS + 60_000);
  return split;
}

async function countMadeBefore(
  db: Queryable,
  km: SnapshotKeyManager,
  dekRef: string | null,
  table: 'authorization_pledges' | 'meeting_commitments',
  initiativeId: string,
  asOf: Date,
): Promise<{ all: number; confirmed: number }> {
  const column = table === 'authorization_pledges' ? 'pledged_at_enc' : 'committed_at_enc';
  const { rows } = await db.query<{ confirmed: boolean; made_enc: Buffer | null }>(
    `select confirmed, ${column} as made_enc from ${table} where initiative_id = $1`,
    [initiativeId],
  );
  let all = 0;
  let confirmed = 0;
  for (const row of rows) {
    let made: number | null = null;
    if (row.made_enc && dekRef) {
      try {
        made = Date.parse(await km.unwrapDek(dekRef, row.made_enc));
      } catch {
        made = null;
      }
    }
    if (made !== null && Number.isFinite(made) && made >= asOf.getTime()) continue;
    all += 1;
    if (row.confirmed) confirmed += 1;
  }
  return { all, confirmed };
}

async function computeSnapshot(db: Queryable, km: SnapshotKeyManager, initiativeId: string, asOf: Date | null): Promise<RawCounts> {
  const { rows } = await db.query<Record<string, string>>(
    `select
       (select count(*) from participants where initiative_id = $1 and ($2::timestamptz is null or joined_at < $2)) as members_all,
       (select count(*) from participants where initiative_id = $1 and ($2::timestamptz is null or joined_at < $2) and confirmed) as members_conf,
       (select count(*) from authorization_pledges where initiative_id = $1) as pledges_all,
       (select count(*) from authorization_pledges where initiative_id = $1 and confirmed) as pledges_conf,
       (select count(*) from strike_commitments where initiative_id = $1 and ($2::timestamptz is null or committed_at < $2)) as strike_all,
       (select count(*) from strike_commitments where initiative_id = $1 and ($2::timestamptz is null or committed_at < $2) and confirmed) as strike_conf,
       (select count(*) from meeting_commitments where initiative_id = $1) as meeting_all,
       (select count(*) from meeting_commitments where initiative_id = $1 and confirmed) as meeting_conf,
       (select count(*) from strike_checkins where initiative_id = $1 and ($2::timestamptz is null or checked_in_at < $2)) as checkins_all,
       (select count(*) from strike_checkins where initiative_id = $1 and ($2::timestamptz is null or checked_in_at < $2) and confirmed) as checkins_conf,
       (select count(*) from test_commitments where initiative_id = $1 and committed_from is not null and ($2::timestamptz is null or committed_from <= $2)) as test_all,
       (select count(*) from test_commitments where initiative_id = $1 and committed_from is not null and ($2::timestamptz is null or committed_from <= $2) and confirmed) as test_conf,
       (select count(*) from test_commitments where initiative_id = $1 and took_part_from is not null and ($2::timestamptz is null or took_part_from <= $2)) as took_all,
       (select count(*) from test_commitments where initiative_id = $1 and took_part_from is not null and ($2::timestamptz is null or took_part_from <= $2) and confirmed) as took_conf,
       (select content_dek_ref from initiatives where id = $1) as dek_ref`,
    [initiativeId, asOf],
  );
  const r = rows[0] ?? {};
  const pair = (k: string): RawPair => ({ all: Number(r[`${k}_all`] ?? 0), confirmed: Number(r[`${k}_conf`] ?? 0) });
  const dekRef = r.dek_ref ?? null;
  const [pledges, meeting] = asOf
    ? await Promise.all([
        countMadeBefore(db, km, dekRef, 'authorization_pledges', initiativeId, asOf),
        countMadeBefore(db, km, dekRef, 'meeting_commitments', initiativeId, asOf),
      ])
    : [pair('pledges'), pair('meeting')];
  return {
    members: pair('members'),
    pledges,
    strike: pair('strike'),
    meeting,
    checkins: pair('checkins'),
    test: pair('test'),
    took: pair('took'),
  };
}

// Computed on the first read in a window and held for it, so every reader in one window sees the same
// numbers, apart from their own new answers.
export async function rawCountSnapshot(
  db: Queryable,
  redis: Redis,
  km: SnapshotKeyManager,
  initiativeId: string,
  windowMs: number,
  now: number = Date.now(),
): Promise<RawCounts> {
  const mark = snapshotMark(windowMs, now);
  if (mark.suffix === null) return computeSnapshot(db, km, initiativeId, null);
  const key = snapshotKey(initiativeId, mark.suffix);
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as RawCounts;
  const fresh = await computeSnapshot(db, km, initiativeId, mark.asOf);
  const set = await redis.set(key, JSON.stringify(fresh), 'PX', mark.ttlMs, 'NX');
  if (set === 'OK') return fresh;
  const winner = await redis.get(key);
  return winner ? (JSON.parse(winner) as RawCounts) : fresh;
}

export async function countSnapshot(
  db: Queryable,
  redis: Redis,
  km: SnapshotKeyManager,
  initiativeId: string,
  windowMs: number,
  now: number = Date.now(),
): Promise<CountSnapshot> {
  return shownCounts(await rawCountSnapshot(db, redis, km, initiativeId, windowMs, now), {});
}

// Your own new answers count in the totals you are shown at once. Everyone else sees them at the next
// five-minute mark.
export async function ownAdds(
  db: Queryable,
  km: SnapshotKeyManager & AnswerKeyManager,
  participantId: string | null,
  asOf: Date | null,
): Promise<OwnAdds> {
  if (!participantId || !asOf) return {};
  const seat = await answerSeat(db, km, participantId);
  if (!seat) return {};
  const { rows } = await db.query<{
    member_after: boolean | null;
    member_conf: boolean | null;
    strike_after: boolean | null;
    strike_conf: boolean | null;
    checkin_after: boolean | null;
    checkin_conf: boolean | null;
    test_after: boolean | null;
    took_after: boolean | null;
    test_conf: boolean | null;
    pledge_enc: Buffer | null;
    pledge_conf: boolean | null;
    meeting_enc: Buffer | null;
    meeting_conf: boolean | null;
    dek_ref: string | null;
  }>(
    `select
       (select content_dek_ref from initiatives where id = $1) as dek_ref,
       (select joined_at >= $3 from participants where id = $2) as member_after,
       (select confirmed from participants where id = $2) as member_conf,
       (select committed_at >= $3 from strike_commitments where initiative_id = $1 and member_link = $4) as strike_after,
       (select confirmed from strike_commitments where initiative_id = $1 and member_link = $4) as strike_conf,
       (select checked_in_at >= $3 from strike_checkins where initiative_id = $1 and member_link = $5) as checkin_after,
       (select confirmed from strike_checkins where initiative_id = $1 and member_link = $5) as checkin_conf,
       (select committed_from > $3 from test_commitments where initiative_id = $1 and member_link = $6) as test_after,
       (select took_part_from > $3 from test_commitments where initiative_id = $1 and member_link = $6) as took_after,
       (select confirmed from test_commitments where initiative_id = $1 and member_link = $6) as test_conf,
       (select pledged_at_enc from authorization_pledges where initiative_id = $1 and member_link = $7) as pledge_enc,
       (select confirmed from authorization_pledges where initiative_id = $1 and member_link = $7) as pledge_conf,
       (select committed_at_enc from meeting_commitments where initiative_id = $1 and member_link = $8) as meeting_enc,
       (select confirmed from meeting_commitments where initiative_id = $1 and member_link = $8) as meeting_conf`,
    [
      seat.initiativeId,
      participantId,
      asOf,
      seatLink(seat, 'strike'),
      seatLink(seat, 'checkin'),
      seatLink(seat, 'test'),
      seatLink(seat, 'pledge'),
      seatLink(seat, 'meeting'),
    ],
  );
  const r = rows[0];
  if (!r) return {};
  const madeAfter = async (enc: Buffer | null): Promise<boolean> => {
    if (!enc || !r.dek_ref) return false;
    try {
      const made = Date.parse(await km.unwrapDek(r.dek_ref, enc));
      return Number.isFinite(made) && made >= asOf.getTime();
    } catch {
      return false;
    }
  };
  const own: OwnAdds = {};
  if (r.member_after) own.members = { confirmed: r.member_conf === true };
  if (r.strike_after) own.strike = { confirmed: r.strike_conf === true };
  if (r.checkin_after) own.checkins = { confirmed: r.checkin_conf === true };
  if (r.test_after) own.test = { confirmed: r.test_conf === true };
  if (r.took_after) own.took = { confirmed: r.test_conf === true };
  if (await madeAfter(r.pledge_enc)) own.pledges = { confirmed: r.pledge_conf === true };
  if (await madeAfter(r.meeting_enc)) own.meeting = { confirmed: r.meeting_conf === true };
  return own;
}

// A poll's tally and a strike's shift totals move in the same five-minute steps, as of the same mark.
export async function pollSnapshot<T>(
  redis: Redis,
  postId: string,
  windowMs: number,
  compute: (asOf: Date | null) => Promise<T>,
  now: number = Date.now(),
): Promise<T> {
  const mark = snapshotMark(windowMs, now);
  if (mark.suffix === null) return compute(null);
  return keyedSnapshot(redis, `counts:poll2:${postId}:${mark.suffix}`, mark.ttlMs, () => compute(mark.asOf));
}

export async function shiftsSnapshot<T>(
  redis: Redis,
  initiativeId: string,
  scope: string,
  windowMs: number,
  compute: (asOf: Date | null) => Promise<T>,
  now: number = Date.now(),
): Promise<T> {
  const mark = snapshotMark(windowMs, now);
  if (mark.suffix === null) return compute(null);
  return keyedSnapshot(redis, `counts:shifts:${initiativeId}:${scope}:${mark.suffix}`, mark.ttlMs, () => compute(mark.asOf));
}

async function keyedSnapshot<T>(redis: Redis, key: string, ttlMs: number, compute: () => Promise<T>): Promise<T> {
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as T;
  const fresh = await compute();
  const set = await redis.set(key, JSON.stringify(fresh), 'PX', ttlMs, 'NX');
  if (set === 'OK') return fresh;
  const winner = await redis.get(key);
  return winner ? (JSON.parse(winner) as T) : fresh;
}
