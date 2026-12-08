// Strike shifts: the organizers add and remove them, and members sign up. Each shift comes with how many
// signed up and whether the reader did, never who.
import type { Fetcher } from './client';
import type { SplitCount } from './types';

export type ShiftScope = 'group' | 'verified';

export interface StrikeShift {
  id: string;
  startsAt: string;
  endsAt: string;
  note: string | null;
  noteSealed?: true;
  count: number;
  split?: SplitCount;
  mine: boolean;
  started: boolean;
}

export interface StrikeShiftsView {
  shifts: StrikeShift[];
  canManage: boolean;
}

export const strikeShiftsKey = (initiativeId: string, scope: ShiftScope) => ['strike-shifts', initiativeId, scope] as const;

export function getStrikeShifts(fetcher: Fetcher, initiativeId: string, scope: ShiftScope) {
  return fetcher<StrikeShiftsView>(`/initiatives/${initiativeId}/strike/shifts?scope=${scope}`);
}

export function addStrikeShift(
  fetcher: Fetcher,
  initiativeId: string,
  shift: { scope: ShiftScope; startsAt: string; endsAt: string } & ({ note?: string } | { noteSealed: string }),
) {
  return fetcher<{ id: string }>(`/initiatives/${initiativeId}/strike/shifts`, { body: shift });
}

export function removeStrikeShift(fetcher: Fetcher, shiftId: string) {
  return fetcher<Record<string, never>>(`/strike/shifts/${shiftId}/remove`, { method: 'POST' });
}

export function signUpForShift(fetcher: Fetcher, shiftId: string) {
  return fetcher<{ committed?: boolean }>(`/strike/shifts/${shiftId}/signup`, { method: 'POST' });
}

export function withdrawFromShift(fetcher: Fetcher, shiftId: string) {
  return fetcher<Record<string, never>>(`/strike/shifts/${shiftId}/withdraw`, { method: 'POST' });
}
