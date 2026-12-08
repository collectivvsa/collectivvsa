// The Verified chat's own meetings, strikes and structure tests, for the organizing team and the members
// it verified in person. Details and records can be sent sealed with that chat's key, and counts come
// without names.
import type { Fetcher } from './client';
import type { CheckinCodeResult, CheckinStartResult, Post } from './types';

export type VerifiedEventKind = 'meeting' | 'strike' | 'test';

export interface VerifiedTimedEvent {
  kind: 'meeting' | 'strike';
  at: string;
  end: string | null;
  details: string | null;
  detailsSealed?: true;
  committedCount: number;
  checkinActive?: boolean;
  checkinStarted?: boolean;
  checkinSession?: string | null;
  checkedInCount?: number;
  mine: { committed: boolean; checkedIn?: boolean };
}

export interface VerifiedTestEvent {
  kind: 'test';
  action: string;
  actionSealed?: true;
  date: string;
  targetPct: number;
  workforceSize: number;
  committedCount: number;
  tookPartCount: number;
  mine: { committed: boolean; tookPart: boolean };
}

export interface VerifiedEventsView {
  meeting: VerifiedTimedEvent | null;
  strike: VerifiedTimedEvent | null;
  test: VerifiedTestEvent | null;
}

export const verifiedEventsKey = (initiativeId: string) => ['verified-events', initiativeId] as const;

export function getVerifiedEvents(fetcher: Fetcher, initiativeId: string) {
  return fetcher<VerifiedEventsView>(`/initiatives/${initiativeId}/verified/events`);
}

export function scheduleVerifiedMeeting(
  fetcher: Fetcher,
  initiativeId: string,
  params: { meetingDate: string; meetingEnd?: string; meetingDetails?: string; meetingDetailsSealed?: string },
) {
  return fetcher<{ meeting: unknown }>(`/initiatives/${initiativeId}/verified/meeting/schedule`, { body: params });
}

export function scheduleVerifiedStrike(
  fetcher: Fetcher,
  initiativeId: string,
  params: { strikeDate: string; strikeEnd?: string; strikeDetails?: string; strikeDetailsSealed?: string },
) {
  return fetcher<{ strike: unknown }>(`/initiatives/${initiativeId}/verified/strike/schedule`, { body: params });
}

export function startVerifiedTest(
  fetcher: Fetcher,
  initiativeId: string,
  params: ({ action: string } | { actionSealed: string }) & { date: string; targetPct: number },
) {
  return fetcher<{ test: unknown }>(`/initiatives/${initiativeId}/verified/test/start`, { body: params });
}

export function endVerifiedEvent(
  fetcher: Fetcher,
  initiativeId: string,
  kind: VerifiedEventKind,
  how: 'cancel' | 'complete',
  words: string | { contentSealed: string; mentions: string[]; frankingTag: string },
) {
  const field = how === 'cancel' ? 'reason' : 'summary';
  return fetcher<{ post: Post }>(`/initiatives/${initiativeId}/verified/${kind}/${how}`, {
    body: typeof words === 'string'
      ? { [field]: words }
      : { [`${field}Sealed`]: words.contentSealed, mentions: words.mentions, frankingTag: words.frankingTag },
  });
}

export function startVerifiedCheckin(fetcher: Fetcher, initiativeId: string) {
  return fetcher<CheckinStartResult>(`/initiatives/${initiativeId}/verified/strike/checkin/start`, { method: 'POST' });
}
export function rotateVerifiedCheckin(fetcher: Fetcher, initiativeId: string) {
  return fetcher<CheckinStartResult>(`/initiatives/${initiativeId}/verified/strike/checkin/rotate`, { method: 'POST' });
}
export function stopVerifiedCheckin(fetcher: Fetcher, initiativeId: string) {
  return fetcher<void>(`/initiatives/${initiativeId}/verified/strike/checkin/stop`, { method: 'POST' });
}
export function getVerifiedCheckinCode(fetcher: Fetcher, initiativeId: string) {
  return fetcher<CheckinCodeResult>(`/initiatives/${initiativeId}/verified/strike/checkin/code`);
}

export function answerVerifiedEvent(fetcher: Fetcher, initiativeId: string, kind: VerifiedEventKind, body: { committed: boolean } | { tookPart: boolean }) {
  return fetcher<{ committed?: boolean; tookPart?: boolean; count: number }>(`/initiatives/${initiativeId}/verified/${kind}/answer`, { body });
}
