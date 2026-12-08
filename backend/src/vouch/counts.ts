// Counts in a group that takes code-only joins: each shows everyone and the confirmed part, and all move
// only in five-minute snapshots held in Redis.
import type { Pool, PoolClient } from 'pg';
import type { Redis } from 'ioredis';

type Queryable = Pool | PoolClient;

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
  test?: SplitCount;
  testTookPart?: SplitCount;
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

const snapshotKey = (initiativeId: string, window: number) => `counts:${initiativeId}:${window}`;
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

async function computeSnapshot(db: Queryable, initiativeId: string): Promise<CountSnapshot> {
  const { rows } = await db.query<Record<string, string>>(
    `select
       (select count(*) from participants where initiative_id = $1) as members_all,
       (select count(*) from participants where initiative_id = $1 and confirmed) as members_conf,
       (select count(*) from authorization_pledges a left join participants p on p.id = a.participant_id where a.initiative_id = $1) as pledges_all,
       (select count(*) from authorization_pledges a left join participants p on p.id = a.participant_id where a.initiative_id = $1 and coalesce(a.confirmed, p.confirmed)) as pledges_conf,
       (select count(*) from strike_commitments s left join participants p on p.id = s.participant_id where s.initiative_id = $1) as strike_all,
       (select count(*) from strike_commitments s left join participants p on p.id = s.participant_id where s.initiative_id = $1 and coalesce(s.confirmed, p.confirmed)) as strike_conf,
       (select count(*) from meeting_commitments m left join participants p on p.id = m.participant_id where m.initiative_id = $1) as meeting_all,
       (select count(*) from meeting_commitments m left join participants p on p.id = m.participant_id where m.initiative_id = $1 and coalesce(m.confirmed, p.confirmed)) as meeting_conf,
       (select count(*) from participants where initiative_id = $1 and checked_in_at is not null) as checkins_all,
       (select count(*) from participants where initiative_id = $1 and checked_in_at is not null and confirmed) as checkins_conf,
       (select count(*) from test_commitments t left join participants p on p.id = t.participant_id where t.initiative_id = $1 and t.committed_from is not null) as test_all,
       (select count(*) from test_commitments t left join participants p on p.id = t.participant_id where t.initiative_id = $1 and t.committed_from is not null and coalesce(t.confirmed, p.confirmed)) as test_conf,
       (select count(*) from test_commitments t left join participants p on p.id = t.participant_id where t.initiative_id = $1 and t.took_part_from is not null) as took_all,
       (select count(*) from test_commitments t left join participants p on p.id = t.participant_id where t.initiative_id = $1 and t.took_part_from is not null and coalesce(t.confirmed, p.confirmed)) as took_conf`,
    [initiativeId],
  );
  const r = rows[0] ?? {};
  const pair = (k: string) => splitCount(Number(r[`${k}_all`] ?? 0), Number(r[`${k}_conf`] ?? 0));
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

// Computed on the first read in a window and held for it, so every reader in one window sees the same
// numbers.
export async function countSnapshot(db: Queryable, redis: Redis, initiativeId: string, now: number = Date.now()): Promise<CountSnapshot> {
  const key = snapshotKey(initiativeId, snapshotWindow(now));
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as CountSnapshot;
  const fresh = await computeSnapshot(db, initiativeId);
  const set = await redis.set(key, JSON.stringify(fresh), 'PX', SNAPSHOT_WINDOW_MS + 60_000, 'NX');
  if (set === 'OK') return fresh;
  const winner = await redis.get(key);
  return winner ? (JSON.parse(winner) as CountSnapshot) : fresh;
}

// A poll's tally and a strike's shift totals move in the same five-minute steps.
export async function pollSnapshot<T>(redis: Redis, postId: string, compute: () => Promise<T>, now: number = Date.now()): Promise<T> {
  const key = `counts:poll2:${postId}:${snapshotWindow(now)}`;
  return keyedSnapshot(redis, key, compute);
}

export async function shiftsSnapshot<T>(redis: Redis, initiativeId: string, scope: string, compute: () => Promise<T>, now: number = Date.now()): Promise<T> {
  return keyedSnapshot(redis, `counts:shifts:${initiativeId}:${scope}:${snapshotWindow(now)}`, compute);
}

async function keyedSnapshot<T>(redis: Redis, key: string, compute: () => Promise<T>): Promise<T> {
  const cached = await redis.get(key);
  if (cached) return JSON.parse(cached) as T;
  const fresh = await compute();
  const set = await redis.set(key, JSON.stringify(fresh), 'PX', SNAPSHOT_WINDOW_MS + 60_000, 'NX');
  if (set === 'OK') return fresh;
  const winner = await redis.get(key);
  return winner ? (JSON.parse(winner) as T) : fresh;
}
