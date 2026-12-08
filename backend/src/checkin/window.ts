// When a check-in is open: started by one of the organizers, within a day either side of the strike, and
// with a code issued for the strike as it is scheduled now.
export const CHECKIN_WINDOW_SLACK_MS = 24 * 60 * 60 * 1000;

export interface CheckinState {
  checkinActive: boolean;
  checkinCode: string | null;
  checkinStrikeDate: Date | null;
  strikeDate: Date | null;
  strikeEnd: Date | null;
}

// The window runs from a day before the strike's start to a day after its end, so it covers the strike's
// day in every time zone.
export function isCheckinWindowOpen(strikeDate: Date | null, strikeEnd: Date | null, now: number = Date.now()): boolean {
  if (!strikeDate) return false;
  const opensAt = strikeDate.getTime() - CHECKIN_WINDOW_SLACK_MS;
  const closesAt = (strikeEnd ?? strikeDate).getTime() + CHECKIN_WINDOW_SLACK_MS;
  if (Number.isNaN(opensAt) || Number.isNaN(closesAt)) return false;
  return now >= opensAt && now <= closesAt;
}

// A code counts only for the exact start time it was issued for, so moving the strike voids it.
export function isCheckinCodeForThisStrike(state: CheckinState): boolean {
  if (!state.checkinCode || !state.checkinStrikeDate || !state.strikeDate) return false;
  return state.checkinStrikeDate.getTime() === state.strikeDate.getTime();
}

// Open means all three: started, inside the window, and the code is for this strike.
export function isCheckinOpen(state: CheckinState, now: number = Date.now()): boolean {
  return state.checkinActive && isCheckinWindowOpen(state.strikeDate, state.strikeEnd, now) && isCheckinCodeForThisStrike(state);
}
