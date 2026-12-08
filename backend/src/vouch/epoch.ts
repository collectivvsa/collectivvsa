// Vouch weeks: Monday-aligned UTC weeks. A vouch is signed under its week's key, so a token shows only the
// week it was vouched in.

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

const MONDAY_OFFSET_MS = 4 * DAY_MS;

// Tokens are accepted from the current week and the four before it. Older keys and spent hashes are then
// deleted.
export const ACCEPTED_PAST_EPOCHS = 4;

export const WEEKLY_COUNT_EPOCHS_KEPT = 4;

export function epochAt(ms: number): number {
  return Math.floor((ms - MONDAY_OFFSET_MS) / WEEK_MS);
}

export function epochStartMs(epoch: number): number {
  return epoch * WEEK_MS + MONDAY_OFFSET_MS;
}

export function currentEpoch(now: number = Date.now()): number {
  return epochAt(now);
}

export function isAcceptedEpoch(epoch: unknown, now: number = Date.now()): epoch is number {
  if (typeof epoch !== 'number' || !Number.isInteger(epoch)) return false;
  const current = epochAt(now);
  return epoch <= current && epoch >= current - ACCEPTED_PAST_EPOCHS;
}

export function oldestAcceptedEpoch(now: number = Date.now()): number {
  return epochAt(now) - ACCEPTED_PAST_EPOCHS;
}

export function oldestKeptWeek(now: number = Date.now()): number {
  return epochAt(now) - (WEEKLY_COUNT_EPOCHS_KEPT - 1);
}
