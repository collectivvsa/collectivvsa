import { COUNTRY } from '../../countries';

export const UNION_FLOOR = COUNTRY.union.floor;
export const UNION_BENCHMARK = COUNTRY.union.benchmark;

export type CommitteeState = 'unmeasured' | 'building' | 'past_floor' | 'ready';

export function committeeState(pledges: number, estimatedUnitSize: number | null): CommitteeState {
  if (estimatedUnitSize == null || estimatedUnitSize <= 0) return 'unmeasured';
  const ratio = pledges / estimatedUnitSize;
  if (ratio >= UNION_BENCHMARK) return 'ready';
  if (ratio >= UNION_FLOOR) return 'past_floor';
  return 'building';
}
