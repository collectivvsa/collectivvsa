// Seals and opens the messages of a member's conversation with the organizing team, to the newest team key
// and the member's own public key, with the words sealed under the group key inside. Nothing is sent plain
// instead.
import type { TFunction } from 'i18next';
import { ApiError, type Fetcher } from '../../api/client';
import { getMemberPublicKey } from '../../api/knownKeys';
import type { TeamMeeting, TeamMeetingBody, TeamMessage } from '../../api/noShortcuts';
import type { SearchMatch, SearchPage } from '../../api/search';
import { namedKeyStatus } from '../../crypto/knownKeys';
import { keyFingerprint } from '../../crypto/postBinding';
import { heldGroupKeys } from '../../crypto/groupKeyStore';
import { heldTeamKeys, openedTeamMessage, sealingEpoch, type OwnKeys } from '../../crypto/teamKeyStore';
import { openTeamText, sealTeamText, teamMessageEpoch } from '../../crypto/teamKeys';
import { matchesNeedle, snippetAround } from '../../lib/searchMatch';
import { refuseTooLong, SEALING_LOCKED } from '../feed/sealedComposer';
import { plainWhereNoneShould } from '../e2ee/plainWhereNoneShould';
import { withoutOurFlags } from '../e2ee/ourFlags';

export const TEAM_MESSAGE_MAX = 2000;

export type TeamMessageText = { body: string } | { bodySealed: string };

export interface TeamSealing {
  initiativeId: string;
  thread: string;
  ownHandle: string;
  own: () => OwnKeys | null;
  side: 'member' | 'lead';
  fetcher: Fetcher;
}

// On the team's side, the member's key comes from the server and is used only if this app's memory of keys
// knows it. Otherwise nothing is sent.
async function memberKeyFor(s: TeamSealing, own: OwnKeys): Promise<string> {
  if (s.side === 'member') return own.publicKey;
  const { publicKey } = await getMemberPublicKey(s.fetcher, s.initiativeId, s.thread);
  if (namedKeyStatus(s.initiativeId, own.subjectId, s.thread, await keyFingerprint(publicKey)) !== 'known') throw new ApiError(409, SEALING_LOCKED);
  return publicKey;
}

async function sealingTo(s: TeamSealing) {
  const own = s.own();
  const epoch = own ? sealingEpoch(s.initiativeId, own.subjectId) : null;
  const groupKeys = own ? heldGroupKeys(s.initiativeId, own.subjectId) : null;
  if (!own || !epoch || !groupKeys || groupKeys.size === 0) throw new ApiError(409, SEALING_LOCKED);
  return { epoch, groupKeys, memberPublicKey: await memberKeyFor(s, own), authorKey: await keyFingerprint(own.publicKey) };
}

import { MEETING_WHERE_MAX } from './MeetingForm';
export { MEETING_WHERE_MAX };

// An invitation's place and note are sealed, and the place is bound to the meeting's time. The time and
// whether it is in person stay readable.
export async function teamMeetingBody(
  s: TeamSealing,
  draft: { at: string; mode: TeamMeeting['mode']; where: string; note?: string },
): Promise<TeamMeetingBody> {
  const where = draft.where.trim();
  if (!where) throw new ApiError(400, 'meeting_where_required');
  refuseTooLong(where, MEETING_WHERE_MAX);
  const note = draft.note?.trim() ?? '';
  if (note) refuseTooLong(note, TEAM_MESSAGE_MAX);
  const { epoch, groupKeys, memberPublicKey, authorKey } = await sealingTo(s);
  const binding = { initiativeId: s.initiativeId, thread: s.thread, author: s.ownHandle, authorKey };
  return {
    at: draft.at,
    mode: draft.mode,
    whereSealed: await sealTeamText(where, { ...binding, at: draft.at }, groupKeys, epoch, memberPublicKey, 'meeting-details'),
    ...(note ? { noteSealed: await sealTeamText(note, binding, groupKeys, epoch, memberPublicKey) } : {}),
  };
}

export async function teamMessageText(s: TeamSealing, text: string): Promise<TeamMessageText> {
  refuseTooLong(text, TEAM_MESSAGE_MAX);
  const own = s.own();
  const epoch = own ? sealingEpoch(s.initiativeId, own.subjectId) : null;
  const groupKeys = own ? heldGroupKeys(s.initiativeId, own.subjectId) : null;
  if (!own || !epoch || !groupKeys || groupKeys.size === 0) throw new ApiError(409, SEALING_LOCKED);
  const memberPublicKey = await memberKeyFor(s, own);
  const binding = { initiativeId: s.initiativeId, thread: s.thread, author: s.ownHandle, authorKey: await keyFingerprint(own.publicKey) };
  return { bodySealed: await sealTeamText(text, binding, groupKeys, epoch, memberPublicKey) };
}

export type TeamMessageFlags = { opened?: boolean; historySealed?: true; notSealed?: true; openedKey?: string };

// Flags only this app may set are dropped from what the server sends. Plain words where this group's apps
// would seal are marked as not sealed.
export function teamMessageShown(s: Pick<TeamSealing, 'initiativeId' | 'thread' | 'own' | 'side'>, wire: TeamMessage, t: TFunction): TeamMessage & TeamMessageFlags {
  const unflagged = withoutOurFlags(wire, ['historySealed', 'notSealed', 'opened', 'openedKey']);
  const raw: TeamMessage = unflagged.meeting ? { ...unflagged, meeting: withoutOurFlags(unflagged.meeting, ['placeState']) } : unflagged;
  const shown = teamMessageOpened(s, raw, t);
  const plainWords = !raw.bodySealed && raw.body.trim() !== '' && !raw.trustShare;
  const plainPlace = !!raw.meeting && !raw.meeting.whereSealed && raw.meeting.where.trim() !== '';
  return (plainWords || plainPlace) && plainWhereNoneShould(s.initiativeId, { sealed: false, writtenAt: raw.editedAt ?? raw.createdAt })
    ? { ...shown, notSealed: true }
    : shown;
}

function teamMessageOpened(s: Pick<TeamSealing, 'initiativeId' | 'thread' | 'own' | 'side'>, raw: TeamMessage, t: TFunction): TeamMessage & TeamMessageFlags {
  const place = raw.meeting?.whereSealed ? placeShown(s, raw, raw.meeting.where) : null;
  const m: TeamMessage & TeamMessageFlags = place
    ? { ...raw, meeting: { ...raw.meeting!, where: place.where, ...(place.placeState ? { placeState: place.placeState } : {}) }, ...(place.authorKey ? { openedKey: place.authorKey } : {}) }
    : raw;
  if (!m.bodySealed) return m;
  const history = m.frankingTag ? { createdAt: m.createdAt, frankingTag: m.frankingTag } : null;
  const opened = openedTeamMessage(m.body, { initiativeId: s.initiativeId, thread: s.thread, author: m.authorHandle }, s.own(), s.side === 'member', 'team-message', history);
  switch (opened.state) {
    case 'open': {
      if (place?.authorKey && opened.authorKey && place.authorKey !== opened.authorKey) {
        const { openedKey: _dropped, ...rest } = m;
        void _dropped;
        return { ...rest, body: t('feed.sealedUnreadable'), opened: false, meeting: { ...rest.meeting!, where: '', placeState: 'unreadable' } };
      }
      return { ...m, body: opened.text, opened: true, ...(history ? { historySealed: true as const } : {}), ...(opened.authorKey ? { openedKey: opened.authorKey } : {}) };
    }
    case 'pending':
      return { ...m, body: '', opened: false };
    case 'locked':
      return { ...m, body: t('inviteWords.lockedMessage'), opened: false };
    case 'unreadable':
      return { ...m, body: t('feed.sealedUnreadable'), opened: false };
  }
}

function placeShown(s: Pick<TeamSealing, 'initiativeId' | 'thread' | 'own' | 'side'>, m: TeamMessage, sealed: string): Pick<TeamMeeting, 'where' | 'placeState'> & { authorKey?: string } {
  const history = m.frankingTag ? { createdAt: m.createdAt } : null;
  const opened = openedTeamMessage(sealed, { initiativeId: s.initiativeId, thread: s.thread, author: m.authorHandle, at: m.meeting?.at ?? '' }, s.own(), s.side === 'member', 'meeting-details', history);
  return opened.state === 'open' ? { where: opened.text, ...(opened.authorKey ? { authorKey: opened.authorKey } : {}) } : { where: '', placeState: opened.state };
}

// Search: the server returns sealed messages as stored, and they are opened and matched here. What cannot
// be opened is counted apart.
export async function withSealedTeamMatches(s: Pick<TeamSealing, 'initiativeId' | 'thread' | 'own' | 'side'>, page: SearchPage, query: string): Promise<SearchPage> {
  const sealed = page.sealed ?? [];
  if (sealed.length === 0) return page;
  const own = s.own();
  const found: SearchMatch[] = [];
  let unopened = 0;
  for (const entry of sealed) {
    const epoch = teamMessageEpoch(entry.contentSealed);
    const key = !own || epoch === null
      ? null
      : s.side === 'member' ? own.privateKey : (heldTeamKeys(own.initiativeId, own.subjectId)?.privates.get(epoch)?.ecdhPrivate ?? null);
    const groupKeys = own ? heldGroupKeys(own.initiativeId, own.subjectId) : null;
    const text = key && groupKeys
      ? await openTeamText(
          entry.contentSealed, { initiativeId: s.initiativeId, thread: s.thread, author: entry.authorHandle ?? '' }, key, s.side === 'member' ? 'member' : 'team', groupKeys,
          'team-message', entry.frankingTag ? { history: new Date(entry.createdAt).toISOString(), frankingTag: entry.frankingTag } : {},
        ).catch(() => null)
      : null;
    if (text === null) {
      unopened += 1;
      continue;
    }
    if (matchesNeedle(text, query)) found.push({ id: entry.id, createdAt: entry.createdAt, field: 'content', snippet: snippetAround(text, query), ...(entry.frankingTag ? { historySealed: true as const } : {}) });
  }
  const matches = [...page.matches, ...found].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
  return { ...page, matches, unopened };
}
