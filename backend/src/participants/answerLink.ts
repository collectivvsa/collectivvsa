// The fingerprint a member's answer is stored under, in place of their id: an HMAC-SHA-256 of the kind of
// answer, any poll, post or shift it is scoped by, and the member's id, under a key derived from the
// group's content key, so a copy of the database cannot say who answered and the link dies with the group.
import { hmacSha256Hex } from '../lib/keyedHash.js';
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

export interface AnswerKeyManager {
  deriveDekSubkey(dekRef: string, info: string): Promise<Buffer>;
}

export type AnswerTable = 'poll' | 'strike' | 'meeting' | 'test' | 'verified' | 'pledge' | 'agreement' | 'shift' | 'room' | 'checkin' | 'bookmark' | 'report' | 'support' | 'team';

export const LEGACY_LINK_TABLES = {
  agreement: { name: 'post_agreements', scope: 'post_id', confirmed: false },
  shift: { name: 'strike_shift_signups', scope: 'shift_id', confirmed: true },
  room: { name: 'room_meeting_answers', scope: 'post_id', confirmed: false },
} as const;
export type LegacyLinkTable = keyof typeof LEGACY_LINK_TABLES;

export const VERIFIED_KINDS = ['meeting', 'strike', 'test'] as const;

const ANSWER_LINK_INFO = 'answer-links-v1';

export function answerLinkKey(km: AnswerKeyManager, dekRef: string): Promise<Buffer> {
  return km.deriveDekSubkey(dekRef, ANSWER_LINK_INFO);
}

// The fingerprint itself, in hex.
export function answerLink(key: Buffer, table: AnswerTable, scope: string, participantId: string): string {
  return hmacSha256Hex(key, `${table}:${scope}:${participantId}`);
}

export interface AnswerSeat {
  participantId: string;
  initiativeId: string;
  confirmed: boolean;
  key: Buffer;
}

// A member's group, whether they are confirmed, and the group's fingerprint key, read together.
export async function answerSeat(db: Queryable, km: AnswerKeyManager, participantId: string): Promise<AnswerSeat | null> {
  const { rows } = await db.query<{ initiative_id: string; content_dek_ref: string; confirmed: boolean }>(
    `select p.initiative_id, i.content_dek_ref, p.confirmed
       from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return null;
  return { participantId, initiativeId: row.initiative_id, confirmed: row.confirmed, key: await answerLinkKey(km, row.content_dek_ref) };
}

export function seatLink(seat: AnswerSeat, table: AnswerTable, scope = ''): string {
  return answerLink(seat.key, table, scope, seat.participantId);
}

// Before a member's agreement, shift sign-up or meeting answer is written, their own row from before, if
// any, is moved onto the fingerprint, so a member never has one row of each kind.
export async function adoptLegacyRow(client: Queryable, seat: AnswerSeat, table: LegacyLinkTable, scope: string): Promise<void> {
  const t = LEGACY_LINK_TABLES[table];
  const link = seatLink(seat, table, scope);
  if (t.confirmed) {
    await client.query(`update ${t.name} set member_link = $1, confirmed = $2, participant_id = null where participant_id = $3 and ${t.scope} = $4`, [
      link,
      seat.confirmed,
      seat.participantId,
      scope,
    ]);
  } else {
    await client.query(`update ${t.name} set member_link = $1, participant_id = null where participant_id = $2 and ${t.scope} = $3`, [
      link,
      seat.participantId,
      scope,
    ]);
  }
}

// For the organizing team's meeting answers, which are shown by name: works out whose each fingerprint is,
// trying the organizing team first and the rest of the group only for what is left.
export async function ownersOfLinks(
  db: Queryable,
  key: Buffer,
  initiativeId: string,
  table: AnswerTable,
  wanted: Array<{ scope: string; link: string }>,
): Promise<Map<string, string>> {
  const owners = new Map<string, string>();
  const pending = new Map<string, Set<string>>();
  for (const { scope, link } of wanted) {
    const set = pending.get(scope) ?? new Set<string>();
    set.add(link);
    pending.set(scope, set);
  }
  const match = (ids: string[]) => {
    for (const [scope, links] of pending) {
      for (const id of ids) {
        const link = answerLink(key, table, scope, id);
        if (links.delete(link)) owners.set(`${scope}:${link}`, id);
        if (links.size === 0) break;
      }
      if (links.size === 0) pending.delete(scope);
    }
  };
  if (pending.size === 0) return owners;
  const leads = await db.query<{ id: string }>(
    "select id from participants where initiative_id = $1 and (is_organizer or co_organizer_state = 'accepted')",
    [initiativeId],
  );
  match(leads.rows.map((r) => r.id));
  if (pending.size === 0) return owners;
  const everyone = await db.query<{ id: string }>('select id from participants where initiative_id = $1 order by id', [initiativeId]);
  match(everyone.rows.map((r) => r.id));
  return owners;
}

// A member's conversation with the organizing team is named by the member's keyed fingerprint, one per
// member, and a conversation from before is moved onto it whole before anything is written to it.
export async function teamThreadLink(db: Queryable, km: AnswerKeyManager, memberId: string): Promise<string | null> {
  const seat = await answerSeat(db, km, memberId);
  return seat ? seatLink(seat, 'team', '') : null;
}

export async function adoptLegacyTeamThread(client: Queryable, initiativeId: string, memberId: string, link: string): Promise<void> {
  await client.query(
    `update team_messages set member_link = $3, member_id = null, author_id = case when author_id = member_id then null else author_id end
      where initiative_id = $1 and member_id = $2`,
    [initiativeId, memberId, link],
  );
  await client.query('update team_thread_reads set member_link = $3, member_id = null where initiative_id = $1 and member_id = $2', [
    initiativeId,
    memberId,
    link,
  ]);
}

export async function teamThreadOwners(
  db: Queryable,
  km: AnswerKeyManager,
  initiativeId: string,
  dekRef: string,
  rows: Array<{ member_link: string | null }>,
): Promise<Map<string, string>> {
  const links = [...new Set(rows.flatMap((r) => (r.member_link ? [r.member_link] : [])))];
  if (links.length === 0) return new Map();
  return cachedOwners(db, await answerLinkKey(km, dekRef), initiativeId, 'team', '', links);
}

const OWNERS_FOR_MS = 10 * 60 * 1000;
const OWNERS_KEPT = 64;
const ownerMaps = new Map<string, { at: number; byLink: Map<string, string>; seen: Set<string> }>();
export async function cachedOwners(
  db: Queryable,
  key: Buffer,
  initiativeId: string,
  table: AnswerTable,
  scope: string,
  links: string[],
): Promise<Map<string, string>> {
  const id = `${initiativeId}|${table}|${scope}|${key.toString('base64')}`;
  const now = Date.now();
  let map = ownerMaps.get(id);
  if (!map || now - map.at >= OWNERS_FOR_MS) {
    map = { at: now, byLink: new Map(), seen: new Set() };
    ownerMaps.delete(id);
    if (ownerMaps.size >= OWNERS_KEPT) ownerMaps.delete(ownerMaps.keys().next().value!);
    ownerMaps.set(id, map);
  }
  if (links.some((link) => !map!.byLink.has(link))) {
    const { rows } = await db.query<{ id: string }>('select id from participants where initiative_id = $1', [initiativeId]);
    for (const { id: memberId } of rows) {
      if (map.seen.has(memberId)) continue;
      map.seen.add(memberId);
      map.byLink.set(answerLink(key, table, scope, memberId), memberId);
    }
  }
  const owners = new Map<string, string>();
  for (const link of links) {
    const owner = map.byLink.get(link);
    if (owner) owners.set(link, owner);
  }
  return owners;
}

async function pollIdsOf(db: Queryable, initiativeId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>("select id from posts where initiative_id = $1 and type = 'poll'", [initiativeId]);
  return rows.map((r) => r.id);
}

export async function agreedPostIdsOf(db: Queryable, initiativeId: string): Promise<string[]> {
  const { rows } = await db.query<{ post_id: string }>(
    `select distinct a.post_id from post_agreements a join posts p on p.id = a.post_id
      where p.initiative_id = $1 and a.member_link is not null`,
    [initiativeId],
  );
  return rows.map((r) => r.post_id);
}

export async function shiftIdsOf(db: Queryable, initiativeId: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>('select id from strike_shifts where initiative_id = $1', [initiativeId]);
  return rows.map((r) => r.id);
}

async function answeredRoomMeetingIdsOf(db: Queryable, initiativeId: string): Promise<string[]> {
  const { rows } = await db.query<{ post_id: string }>(
    'select distinct post_id from room_meeting_answers where initiative_id = $1 and member_link is not null',
    [initiativeId],
  );
  return rows.map((r) => r.post_id);
}

export interface DeletedAnswers {
  pollIds: string[];
  agreedPostIds: string[];
  checkedIn: boolean;
}

// Deletes every answer a member gave, in all six tables, and their agreements, shift sign-ups and meeting
// answers, as they leave. Returns the polls they had voted in and the posts they had agreed with, so their
// totals can be announced again.
export async function deleteAnswersForMember(client: Queryable, km: AnswerKeyManager, participantId: string): Promise<DeletedAnswers> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return { pollIds: [], agreedPostIds: [], checkedIn: false };
  const checkin = await client.query('delete from strike_checkins where initiative_id = $1 and member_link = $2', [
    seat.initiativeId,
    seatLink(seat, 'checkin'),
  ]);
  for (const [table, name] of [
    ['strike', 'strike_commitments'],
    ['meeting', 'meeting_commitments'],
    ['test', 'test_commitments'],
    ['pledge', 'authorization_pledges'],
  ] as const) {
    await client.query(`delete from ${name} where initiative_id = $1 and member_link = $2`, [seat.initiativeId, seatLink(seat, table)]);
  }
  await client.query('delete from verified_event_answers where initiative_id = $1 and member_link = any($2::text[])', [
    seat.initiativeId,
    VERIFIED_KINDS.map((kind) => seatLink(seat, 'verified', kind)),
  ]);
  const shifts = await shiftIdsOf(client, seat.initiativeId);
  if (shifts.length > 0) {
    await client.query('delete from strike_shift_signups where initiative_id = $1 and member_link = any($2::text[])', [
      seat.initiativeId,
      shifts.map((shiftId) => seatLink(seat, 'shift', shiftId)),
    ]);
  }
  const { rows: bookmarked } = await client.query<{ post_id: string }>(
    `select distinct b.post_id from post_bookmarks b join posts p on p.id = b.post_id
      where p.initiative_id = $1 and b.owner_link is not null`,
    [seat.initiativeId],
  );
  if (bookmarked.length > 0) {
    await client.query('delete from post_bookmarks where owner_link = any($1::text[])', [
      bookmarked.map((r) => seatLink(seat, 'bookmark', r.post_id)),
    ]);
  }
  const { rows: reportGroups } = await client.query<{ post_ref: string }>(
    'select distinct post_ref from reports where initiative_id = $1 and reporter_link is not null',
    [seat.initiativeId],
  );
  if (reportGroups.length > 0) {
    await client.query('delete from reports where initiative_id = $1 and reporter_link = any($2::text[])', [
      seat.initiativeId,
      reportGroups.map((r) => seatLink(seat, 'report', r.post_ref)),
    ]);
  }
  const { rows: threads } = await client.query<{ kind: string; report_handle: string | null; takedown_post_ref: string | null }>(
    'select kind, report_handle, takedown_post_ref from support_conversations where initiative_id = $1 and author_link is not null',
    [seat.initiativeId],
  );
  if (threads.length > 0) {
    const scope = (t: { kind: string; report_handle: string | null; takedown_post_ref: string | null }) =>
      t.kind === 'report' ? `report:${t.report_handle}` : t.kind === 'takedown' ? `takedown:${t.takedown_post_ref}` : 'member';
    await client.query('delete from support_conversations where initiative_id = $1 and author_link = any($2::text[])', [
      seat.initiativeId,
      threads.map((t) => seatLink(seat, 'support', scope(t))),
    ]);
  }
  const teamLink = seatLink(seat, 'team', '');
  await client.query('delete from team_messages where initiative_id = $1 and member_link = $2', [seat.initiativeId, teamLink]);
  await client.query('delete from team_thread_reads where initiative_id = $1 and member_link = $2', [seat.initiativeId, teamLink]);
  const meetings = await answeredRoomMeetingIdsOf(client, seat.initiativeId);
  if (meetings.length > 0) {
    await client.query('delete from room_meeting_answers where initiative_id = $1 and member_link = any($2::text[])', [
      seat.initiativeId,
      meetings.map((postId) => seatLink(seat, 'room', postId)),
    ]);
  }
  const agreedPosts = await agreedPostIdsOf(client, seat.initiativeId);
  const agreedPostIds =
    agreedPosts.length === 0
      ? []
      : (
          await client.query<{ post_id: string }>('delete from post_agreements where member_link = any($1::text[]) returning post_id', [
            agreedPosts.map((postId) => seatLink(seat, 'agreement', postId)),
          ])
        ).rows.map((r) => r.post_id);
  const polls = await pollIdsOf(client, seat.initiativeId);
  const pollIds =
    polls.length === 0
      ? []
      : (
          await client.query<{ poll_id: string }>('delete from poll_responses where member_link = any($1::text[]) returning poll_id', [
            polls.map((pollId) => seatLink(seat, 'poll', pollId)),
          ])
        ).rows.map((r) => r.poll_id);
  return { pollIds, agreedPostIds, checkedIn: (checkin.rowCount ?? 0) > 0 };
}

// When a member becomes confirmed, their answers given before are counted as confirmed from then on.
export async function confirmAnswersForMember(client: Queryable, km: AnswerKeyManager, participantId: string): Promise<void> {
  const seat = await answerSeat(client, km, participantId);
  if (!seat) return;
  for (const [table, name] of [
    ['strike', 'strike_commitments'],
    ['meeting', 'meeting_commitments'],
    ['test', 'test_commitments'],
    ['pledge', 'authorization_pledges'],
  ] as const) {
    await client.query(`update ${name} set confirmed = true where initiative_id = $1 and member_link = $2`, [seat.initiativeId, seatLink(seat, table)]);
  }
  await client.query('update verified_event_answers set confirmed = true where initiative_id = $1 and member_link = any($2::text[])', [
    seat.initiativeId,
    VERIFIED_KINDS.map((kind) => seatLink(seat, 'verified', kind)),
  ]);
  const polls = await pollIdsOf(client, seat.initiativeId);
  if (polls.length > 0) {
    await client.query('update poll_responses set confirmed = true where member_link = any($1::text[])', [
      polls.map((pollId) => seatLink(seat, 'poll', pollId)),
    ]);
  }
  await client.query('update strike_checkins set confirmed = true where initiative_id = $1 and member_link = $2', [
    seat.initiativeId,
    seatLink(seat, 'checkin'),
  ]);
  const shifts = await shiftIdsOf(client, seat.initiativeId);
  if (shifts.length > 0) {
    await client.query('update strike_shift_signups set confirmed = true where initiative_id = $1 and member_link = any($2::text[])', [
      seat.initiativeId,
      shifts.map((shiftId) => seatLink(seat, 'shift', shiftId)),
    ]);
  }
}
