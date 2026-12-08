// Counts how often each avatar and emblem is picked, for the operator console. Each row is one avatar
// or emblem and a number, with no member, group or time.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';

export type AppearanceKind = 'avatar' | 'emblem';

export interface AppearanceCounts {
  asOf: string;
  avatar: Record<string, number>;
  emblem: Record<string, number>;
}

// The counts are computed at the first read in each 5-minute window and kept in Redis until the window
// ends, so later reads in it get the same copy. Without Redis, each read counts afresh.
export const APPEARANCE_WINDOW_MS = 5 * 60 * 1000;
const CACHE_PREFIX = 'appearance-counts:';

export function appearanceWindowStart(now: number, windowMs = APPEARANCE_WINDOW_MS): Date {
  return new Date(Math.floor(now / windowMs) * windowMs);
}

// Adds one to the count for a picked avatar or emblem.
export async function recordAppearancePick(db: Pool, kind: AppearanceKind, key: string): Promise<void> {
  const trimmed = key.trim();
  if (!trimmed) return;
  await db.query(
    `insert into appearance_picks (kind, key, picks) values ($1, $2, 1)
     on conflict (kind, key) do update set picks = appearance_picks.picks + 1`,
    [kind, trimmed],
  );
}

export async function readAppearanceCounts(
  db: Pool,
  redis: Redis,
  now: number = Date.now(),
): Promise<AppearanceCounts> {
  const boundary = appearanceWindowStart(now);
  const cacheKey = `${CACHE_PREFIX}${boundary.getTime()}`;

  const cached = await redis.get(cacheKey).catch(() => null);
  if (cached) {
    try {
      return JSON.parse(cached) as AppearanceCounts;
    } catch {
    }
  }

  const { rows } = await db.query<{ kind: string; key: string; picks: string }>(
    'select kind, key, picks from appearance_picks order by picks desc, key asc',
  );
  const counts: AppearanceCounts = { asOf: boundary.toISOString(), avatar: {}, emblem: {} };
  for (const row of rows) {
    const bucket = row.kind === 'emblem' ? counts.emblem : row.kind === 'avatar' ? counts.avatar : null;
    if (bucket) bucket[row.key] = Number(row.picks);
  }

  await redis
    .set(cacheKey, JSON.stringify(counts), 'PX', APPEARANCE_WINDOW_MS + 30_000)
    .catch(() => null);
  return counts;
}
