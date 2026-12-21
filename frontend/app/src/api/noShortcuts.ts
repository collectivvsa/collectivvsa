// Organizing features: the stepping-forward ladder, members' conversations with the organizing team, the
// structure test, areas and coverage, and naming a coworker someone would go to.
import { queryOptions } from '@tanstack/react-query';
import type { Fetcher } from './client';
import { afterNextMark } from './rosterMark';
import { noteTakenBack, withOwnCount } from './ownCounts';
import { usernameHash } from '../crypto/usernameHash';
import { HANDLE_SHAPE as HANDLE_FORM } from '../crypto/handles';
import { leadWordsBody, type LeadWordsInput } from './initiatives';
import type { MajorityTestSummary, Post } from './types';
import { supportThreadQuery, type SupportThreadPageOpts } from './support';
import type { SealedName } from './types';

// Stepping forward: totals per level, and names by level. Level 1 names go to the organizing team only,
// levels 2 and 3 to every member.
export type LadderLevel = 0 | 1 | 2 | 3;
export interface LadderView {
  totals: [number, number, number, number];
  mine: LadderLevel;
  open?: LadderName[];
  group: LadderName[];
  public: LadderName[];
  nextMarkInMs?: number | null;
}
export interface LadderName {
  handle: string;
  name: string;
  sealedName?: SealedName | null;
  teamThread?: boolean;
}
export function getLadder(fetcher: Fetcher, initiativeId: string) {
  return fetcher<LadderView>(`/initiatives/${initiativeId}/ladder`);
}
export function ladderQuery(fetcher: Fetcher, initiativeId: string) {
  return queryOptions({
    queryKey: ['ladder', initiativeId],
    queryFn: () => getLadder(fetcher, initiativeId),
    refetchInterval: (q) => afterNextMark(q.state.data?.nextMarkInMs),
  });
}
export function setLadderLevel(fetcher: Fetcher, initiativeId: string, level: LadderLevel, confirmed: boolean) {
  return fetcher<{ level: LadderLevel }>(`/initiatives/${initiativeId}/ladder`, { method: 'PUT', body: { level, confirmed } });
}

// A member's conversation with the organizing team. Text and a meeting's place can be sent sealed in the
// browser.
export interface TeamMessage {
  id: string;
  fromMember: boolean;
  authorName: string;
  authorSealedName?: SealedName | null;
  authorHandle: string;
  authorAvatar: string;
  authorEmblem: string | null;
  authorRole: 'organizer' | 'coOrganizer' | 'member';
  mine: boolean;
  body: string;
  bodySealed?: true;
  frankingTag?: string;
  createdAt: string;
  editedAt: string | null;
  meeting?: TeamMeeting | null;
  trustShare?: { count: number } | null;
}
export interface TeamMeeting {
  at: string;
  mode: 'in_person' | 'virtual';
  where: string;
  whereSealed?: true;
  placeState?: 'pending' | 'locked' | 'unreadable';
  rsvp: 'yes' | 'no' | null;
  heldAt: string | null;
}
export interface TeamThreadSummary {
  memberHandle: string;
  memberName: string;
  memberSealedName?: SealedName | null;
  memberAvatar: string;
  lastAt: string;
  lastFromMember: boolean;
  unread?: boolean;
}
export function getMyTeamThread(fetcher: Fetcher, initiativeId: string, opts?: SupportThreadPageOpts) {
  return fetcher<{ messages: TeamMessage[] }>(`/initiatives/${initiativeId}/team-thread${supportThreadQuery(opts)}`).then((r) => r.messages);
}
export type TeamMessageText = { body: string } | { bodySealed: string };
const asText = (text: string | TeamMessageText): TeamMessageText => (typeof text === 'string' ? { body: text } : text);
export function writeToTeam(fetcher: Fetcher, initiativeId: string, text: string | TeamMessageText) {
  return fetcher<TeamMessage>(`/initiatives/${initiativeId}/team-thread`, { method: 'POST', body: asText(text) });
}
export interface TeamThreadsCursor {
  at: string;
  id: string;
}
export function listTeamThreads(fetcher: Fetcher, initiativeId: string, before?: TeamThreadsCursor | null) {
  const q = before ? `?${new URLSearchParams({ beforeAt: before.at, beforeId: before.id }).toString()}` : '';
  return fetcher<{ threads: TeamThreadSummary[]; next?: TeamThreadsCursor | null }>(`/initiatives/${initiativeId}/team-threads${q}`);
}
export function getTeamThread(fetcher: Fetcher, initiativeId: string, handle: string, opts?: SupportThreadPageOpts) {
  return fetcher<{ member: { handle: string; name: string; sealedName?: SealedName | null; canWrite?: boolean | null }; messages: TeamMessage[] }>(
    `/initiatives/${initiativeId}/team-threads/${encodeURIComponent(handle)}${supportThreadQuery(opts)}`,
  );
}
export function replyInTeamThread(fetcher: Fetcher, initiativeId: string, handle: string, text: string | TeamMessageText) {
  return fetcher<TeamMessage>(`/initiatives/${initiativeId}/team-threads/${encodeURIComponent(handle)}`, { method: 'POST', body: asText(text) });
}
export function editTeamMessage(fetcher: Fetcher, messageId: string, text: string | TeamMessageText) {
  return fetcher<TeamMessage>(`/team-messages/${encodeURIComponent(messageId)}/edit`, { method: 'POST', body: asText(text) });
}
export function deleteTeamMessage(fetcher: Fetcher, messageId: string) {
  return fetcher<{ deleted: true }>(`/team-messages/${encodeURIComponent(messageId)}`, { method: 'DELETE' });
}
export type TeamMeetingBody =
  | { at: string; mode: TeamMeeting['mode']; where: string; note?: string }
  | { at: string; mode: TeamMeeting['mode']; whereSealed: string; noteSealed?: string };
export function inviteToMeeting(fetcher: Fetcher, initiativeId: string, handle: string, meeting: TeamMeetingBody) {
  return fetcher<TeamMessage>(`/initiatives/${initiativeId}/team-threads/${encodeURIComponent(handle)}/meetings`, { method: 'POST', body: meeting });
}
export function answerMeeting(fetcher: Fetcher, messageId: string, answer: 'yes' | 'no') {
  return fetcher<TeamMessage>(`/team-messages/${encodeURIComponent(messageId)}/rsvp`, { method: 'POST', body: { answer } });
}
export function markMeetingHeld(fetcher: Fetcher, messageId: string, held: boolean) {
  return fetcher<TeamMessage>(`/team-messages/${encodeURIComponent(messageId)}/held`, { method: 'POST', body: { held } });
}

export interface MeetingReminder {
  messageId: string;
  memberHandle: string;
  memberName: string;
  memberSealedName?: SealedName | null;
  at: string;
}

export function getMeetingReminders(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ reminders: MeetingReminder[] }>(`/initiatives/${initiativeId}/meeting-reminders`);
}

// The structure test: each answer returns the member's own state and the count as shown to them: the last
// five-minute mark's, with their own answer.
export interface MajorityTest {
  action: string;
  date: string;
  targetPct: number;
}
export type MajorityTestStart = Omit<MajorityTest, 'action'> & ({ action: string } | { actionSealed: string });
export function startMajorityTest(fetcher: Fetcher, initiativeId: string, test: MajorityTestStart) {
  return fetcher<{ majorityTest: MajorityTestSummary; post: Post }>(`/initiatives/${initiativeId}/test/start`, { method: 'POST', body: test });
}
type OwnCountReply = { count: number; countsAsOf?: string | null; addedForYou?: string[] };
export async function commitToTest(fetcher: Fetcher, initiativeId: string) {
  return withOwnCount(initiativeId, 'test', await fetcher<{ committed: boolean } & OwnCountReply>(`/initiatives/${initiativeId}/test/commit`, { method: 'POST' }));
}
export async function withdrawFromTest(fetcher: Fetcher, initiativeId: string) {
  const reply = await fetcher<{ committed: boolean } & OwnCountReply>(`/initiatives/${initiativeId}/test/withdraw`, { method: 'POST' });
  noteTakenBack(initiativeId, 'test');
  return withOwnCount(initiativeId, 'test', reply);
}
export async function setTookPart(fetcher: Fetcher, initiativeId: string, tookPart: boolean) {
  const reply = await fetcher<{ tookPart: boolean } & OwnCountReply>(`/initiatives/${initiativeId}/test/took-part`, { method: 'POST', body: { tookPart } });
  if (!tookPart) noteTakenBack(initiativeId, 'took');
  return withOwnCount(initiativeId, 'took', reply);
}
export function completeMajorityTest(fetcher: Fetcher, initiativeId: string, summary: LeadWordsInput) {
  return fetcher<{ post: Post }>(`/initiatives/${initiativeId}/test/complete`, { method: 'POST', body: leadWordsBody('summary', summary) });
}
export function cancelMajorityTest(fetcher: Fetcher, initiativeId: string, reason: LeadWordsInput) {
  return fetcher<{ post: Post }>(`/initiatives/${initiativeId}/test/cancel`, { method: 'POST', body: leadWordsBody('reason', reason) });
}

// Areas: coverage per area as of a five-minute step, withheld under five, and the area the reader chose.
export interface Area {
  id: string;
  name: string;
  estimate: number | null;
  nameSealed?: true;
}
export type AreaInput = { id?: string; estimate: number | null } & ({ name: string } | { nameSealed: string });
export interface AreasView {
  areas: Area[];
  coverage: { areaId: string; count: number | null }[];
  unchosen: number | null;
  mine: string | null;
  building: CoverageBuildingKind;
  teamless?: string[];
  nextMarkInMs?: number | null;
}
export type CoverageBuildingKind = 'factory' | 'office';
export function getAreas(fetcher: Fetcher, initiativeId: string) {
  return fetcher<AreasView>(`/initiatives/${initiativeId}/areas`);
}
export function areasQuery(fetcher: Fetcher, initiativeId: string) {
  return queryOptions({
    queryKey: ['areas', initiativeId],
    queryFn: () => getAreas(fetcher, initiativeId),
    refetchInterval: (q) => afterNextMark(q.state.data?.nextMarkInMs),
  });
}
export function saveAreas(
  fetcher: Fetcher,
  initiativeId: string,
  areas: AreaInput[],
  building: CoverageBuildingKind,
) {
  return fetcher<{ areas: Area[]; building: CoverageBuildingKind }>(`/initiatives/${initiativeId}/areas`, { method: 'PUT', body: { areas, building } });
}
export function chooseMyArea(fetcher: Fetcher, initiativeId: string, areaId: string | null) {
  return fetcher<{ mine: string | null }>(`/initiatives/${initiativeId}/areas/mine`, { method: 'PUT', body: { areaId } });
}

// Someone you'd go to: a member sees how many named them only from two up, and the organizing team sees
// how many members two or more coworkers named, never who.
export interface TrustView {
  mine: { handle: string; name: string; sealedName?: SealedName | null; createdAt: string }[];
  namedCount: number | null;
  teamNamed?: { count: number | null } | null;
}
export interface VerifiedView {
  members: string[];
  mine: boolean;
}
export function getVerified(fetcher: Fetcher, initiativeId: string) {
  return fetcher<VerifiedView>(`/initiatives/${initiativeId}/verified`);
}
// The organizing team marks a member verified in person, by handle.
export function setVerified(fetcher: Fetcher, initiativeId: string, handle: string, verified: boolean) {
  return fetcher<{ verified: boolean; verifiedAt: string | null }>(`/initiatives/${initiativeId}/members/${encodeURIComponent(handle)}/verified`, {
    method: 'POST',
    body: { verified },
  });
}
export function getTrust(fetcher: Fetcher, initiativeId: string) {
  return fetcher<TrustView>(`/initiatives/${initiativeId}/trust`);
}
export function shareTrustCount(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ message: TeamMessage }>(`/initiatives/${initiativeId}/trust/share`, { method: 'POST', body: {} });
}
// Naming someone sends the hash of what was typed, and the text itself only when it has a handle's exact
// form, since handles are public.

export async function nameTrusted(fetcher: Fetcher, initiativeId: string, name: string) {
  const typed = name.trim().replace(/^@/, '');
  const body = { nameHash: await usernameHash(initiativeId, typed), ...(HANDLE_FORM.test(typed) ? { handle: typed } : {}) };
  return fetcher<{ named: true }>(`/initiatives/${initiativeId}/trust`, { method: 'POST', body });
}
export function withdrawTrusted(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ withdrawn: true }>(`/initiatives/${initiativeId}/trust/${encodeURIComponent(handle)}`, { method: 'DELETE' });
}
