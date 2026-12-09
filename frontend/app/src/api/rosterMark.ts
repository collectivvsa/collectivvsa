// The member lists change only at a mark a few minutes apart, so the app asks again just after the next one,
// a few seconds late at random so a group's apps do not all ask at once.
export function afterNextMark(nextMarkInMs: number | null | undefined, jitter: number = Math.random()): number | false {
  if (typeof nextMarkInMs !== 'number' || !Number.isFinite(nextMarkInMs) || nextMarkInMs < 0) return false;
  return Math.round(nextMarkInMs) + 1_000 + Math.floor(jitter * 14_000);
}
