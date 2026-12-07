export const CHECKIN_WINDOW_SLACK_MS = 24 * 60 * 60 * 1000;

export interface CheckinState {
  checkinActive: boolean;
  checkinCode: string | null;
  checkinStrikeDate: Date | null;
  strikeDate: Date | null;
  strikeEnd: Date | null;
}

export function isCheckinWindowOpen(strikeDate: Date | null, strikeEnd: Date | null, now: number = Date.now()): boolean {
  if (!strikeDate) return false;
  const opensAt = strikeDate.getTime() - CHECKIN_WINDOW_SLACK_MS;
  const closesAt = (strikeEnd ?? strikeDate).getTime() + CHECKIN_WINDOW_SLACK_MS;
  if (Number.isNaN(opensAt) || Number.isNaN(closesAt)) return false;
  return now >= opensAt && now <= closesAt;
}

export function isCheckinCodeForThisStrike(state: CheckinState): boolean {
  if (!state.checkinCode || !state.checkinStrikeDate || !state.strikeDate) return false;
  return state.checkinStrikeDate.getTime() === state.strikeDate.getTime();
}

export function isCheckinOpen(state: CheckinState, now: number = Date.now()): boolean {
  return state.checkinActive && isCheckinWindowOpen(state.strikeDate, state.strikeEnd, now) && isCheckinCodeForThisStrike(state);
}
