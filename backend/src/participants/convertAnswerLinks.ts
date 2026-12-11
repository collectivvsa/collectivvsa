// The one-time conversion of rows stored in an older form: member ids become fingerprints in agreements,
// shift sign-ups, meeting answers, check-ins, bookmarks, reports and conversations, and join times, read
// markers and password fingerprints take their new form. A group on legal hold or closing is only counted.
import type { Pool, PoolClient } from 'pg';
import { answerLink, answerLinkKey, type AnswerKeyManager } from './answerLink.js';
import { moveMarkers, MARKER_COLUMNS, MARKER_KEYS, type MarkerKeys } from './readMarkers.js';
import { PLAIN_PASSWORD_HASH, sealPasswordHash } from '../auth/passwordAtRest.js';
import { noteOwnBookmarks, type IndexKeys } from '../posts/ownBookmarkIndex.js';

export interface ConversionResult {
  groups: number;
  rows: number;
  joinTimes: number;
  markers: number;
  passwords: number;
  skippedHeld: number;
  skippedClosing: number;
  failed: number;
}

interface LegacyRow {
  participant_id: string;
  confirmed: boolean;
  scope: string;
}

const TABLES = [
  { table: 'agreement', name: 'post_agreements', scope: 't.post_id::text', where: 't.post_id in (select id from posts where initiative_id = $1)', confirmed: false },
  { table: 'shift', name: 'strike_shift_signups', scope: 't.shift_id::text', where: 't.initiative_id = $1', confirmed: true },
  { table: 'room', name: 'room_meeting_answers', scope: 't.post_id::text', where: 't.initiative_id = $1', confirmed: false },
] as const;

async function convertGroup(client: PoolClient, key: () => Promise<Buffer>, initiativeId: string, km: IndexKeys): Promise<number> {
  let converted = 0;
  for (const t of TABLES) {
    const { rows } = await client.query<LegacyRow>(
      `select t.participant_id, p.confirmed, ${t.scope} as scope
         from ${t.name} t join participants p on p.id = t.participant_id
        where ${t.where} and t.participant_id is not null`,
      [initiativeId],
    );
    if (rows.length === 0) continue;
    const groupKey = await key();
    const links = rows.map((r) => answerLink(groupKey, t.table, r.scope, r.participant_id));
    const { rowCount } = await client.query(
      `update ${t.name} t
          set member_link = v.link, ${t.confirmed ? 'confirmed = v.confirmed, ' : ''}participant_id = null
         from unnest($1::uuid[], $2::text[], $3::boolean[], $4::text[]) as v(participant_id, link, confirmed, scope)
        where t.participant_id = v.participant_id and ${t.scope} = v.scope`,
      [rows.map((r) => r.participant_id), links, rows.map((r) => r.confirmed), rows.map((r) => r.scope)],
    );
    converted += rowCount ?? 0;
  }
  return (
    converted +
    (await convertCheckins(client, key, initiativeId)) +
    (await convertBookmarks(client, key, initiativeId, km)) +
    (await convertReportsAndThreads(client, key, initiativeId)) +
    (await convertTeamThreads(client, key, initiativeId))
  );
}

// Moves each member's conversation with the organizing team, and the team's reading records of it, from
// the member id to the member's fingerprint; the member's own messages lose their id as author.
async function convertTeamThreads(client: PoolClient, key: () => Promise<Buffer>, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ member_id: string }>(
    `select distinct member_id from team_messages where initiative_id = $1 and member_id is not null
     union
     select distinct member_id from team_thread_reads where initiative_id = $1 and member_id is not null`,
    [initiativeId],
  );
  if (rows.length === 0) return 0;
  const groupKey = await key();
  let converted = 0;
  for (const { member_id: memberId } of rows) {
    const link = answerLink(groupKey, 'team', '', memberId);
    const messages = await client.query(
      `update team_messages set member_link = $3, member_id = null, author_id = case when author_id = member_id then null else author_id end
        where initiative_id = $1 and member_id = $2`,
      [initiativeId, memberId, link],
    );
    const reads = await client.query('update team_thread_reads set member_link = $3, member_id = null where initiative_id = $1 and member_id = $2', [
      initiativeId,
      memberId,
      link,
    ]);
    converted += (messages.rowCount ?? 0) + (reads.rowCount ?? 0);
  }
  return converted;
}

// Moves each report's filer and each conversation with us from the member id to the member's fingerprint.
async function convertReportsAndThreads(client: PoolClient, key: () => Promise<Buffer>, initiativeId: string): Promise<number> {
  const { rows: reports } = await client.query<{ handle: string; reporter_participant_id: string; post_ref: string }>(
    'select handle, reporter_participant_id, post_ref from reports where initiative_id = $1 and reporter_participant_id is not null',
    [initiativeId],
  );
  const { rows: threads } = await client.query<{ handle: string; author_participant_id: string; kind: string; report_handle: string | null; takedown_post_ref: string | null }>(
    `select handle, author_participant_id, kind, report_handle, takedown_post_ref from support_conversations
      where initiative_id = $1 and author_participant_id is not null`,
    [initiativeId],
  );
  if (reports.length === 0 && threads.length === 0) return 0;
  const groupKey = await key();
  let converted = 0;
  if (reports.length > 0) {
    const { rowCount } = await client.query(
      `update reports r set reporter_link = v.link, reporter_participant_id = null
         from unnest($1::uuid[], $2::text[]) as v(handle, link) where r.handle = v.handle`,
      [reports.map((r) => r.handle), reports.map((r) => answerLink(groupKey, 'report', r.post_ref, r.reporter_participant_id))],
    );
    converted += rowCount ?? 0;
  }
  if (threads.length > 0) {
    const scope = (t: { kind: string; report_handle: string | null; takedown_post_ref: string | null }) =>
      t.kind === 'report' ? `report:${t.report_handle}` : t.kind === 'takedown' ? `takedown:${t.takedown_post_ref}` : 'member';
    const { rowCount } = await client.query(
      `update support_conversations c set author_link = v.link, author_participant_id = null
         from unnest($1::uuid[], $2::text[]) as v(handle, link) where c.handle = v.handle`,
      [threads.map((t) => t.handle), threads.map((t) => answerLink(groupKey, 'support', scope(t), t.author_participant_id))],
    );
    converted += rowCount ?? 0;
  }
  return converted;
}

// Moves each member's private bookmark from their member id to their fingerprint for that post.
async function convertBookmarks(client: PoolClient, key: () => Promise<Buffer>, initiativeId: string, km: IndexKeys): Promise<number> {
  const { rows } = await client.query<{ post_id: string; owner_participant_id: string }>(
    `select b.post_id, b.owner_participant_id from post_bookmarks b join posts p on p.id = b.post_id
      where p.initiative_id = $1 and b.owner_participant_id is not null`,
    [initiativeId],
  );
  if (rows.length === 0) return 0;
  const groupKey = await key();
  const { rowCount } = await client.query(
    `update post_bookmarks b set owner_link = v.link, owner_participant_id = null
       from unnest($1::uuid[], $2::uuid[], $3::text[]) as v(post_id, owner, link)
      where b.post_id = v.post_id and b.owner_participant_id = v.owner`,
    [rows.map((r) => r.post_id), rows.map((r) => r.owner_participant_id), rows.map((r) => answerLink(groupKey, 'bookmark', r.post_id, r.owner_participant_id))],
  );
  const byOwner = new Map<string, string[]>();
  for (const r of rows) byOwner.set(r.owner_participant_id, [...(byOwner.get(r.owner_participant_id) ?? []), r.post_id]);
  for (const [owner, posts] of byOwner) await noteOwnBookmarks(client, km, owner, { add: posts }, { fromNothing: true });
  return rowCount ?? 0;
}

// Moves each check-in at the group's strike from the member's row to a row under their fingerprint.
async function convertCheckins(client: PoolClient, key: () => Promise<Buffer>, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ id: string; confirmed: boolean; checked_in_at: Date }>(
    'select id, confirmed, checked_in_at from participants where initiative_id = $1 and checked_in_at is not null',
    [initiativeId],
  );
  if (rows.length === 0) return 0;
  const groupKey = await key();
  await client.query(
    `insert into strike_checkins (initiative_id, member_link, confirmed, checked_in_at)
     select $1, v.link, v.confirmed, v.at from unnest($2::text[], $3::boolean[], $4::timestamptz[]) as v(link, confirmed, at)
     on conflict (member_link) do nothing`,
    [initiativeId, rows.map((r) => answerLink(groupKey, 'checkin', '', r.id)), rows.map((r) => r.confirmed), rows.map((r) => r.checked_in_at)],
  );
  const { rowCount } = await client.query('update participants set checked_in_at = null where initiative_id = $1 and id = any($2::uuid[])', [
    initiativeId,
    rows.map((r) => r.id),
  ]);
  return rowCount ?? 0;
}

// Floors each member's join time to the five-minute mark, as new members' are stored.
async function floorJoinTimes(client: PoolClient, initiativeId: string): Promise<number> {
  const { rowCount } = await client.query(
    'update participants set joined_at = cva_floor_join_time(joined_at) where initiative_id = $1 and joined_at <> cva_floor_join_time(joined_at)',
    [initiativeId],
  );
  return rowCount ?? 0;
}

// Moves each member's read markers from their plain columns into the one value encrypted with the group's
// content key, as every new write does.
async function sealReadMarkers(client: PoolClient, km: MarkerKeys, initiativeId: string): Promise<number> {
  const { rows } = await client.query<{ id: string }>(
    `select id from participants where initiative_id = $1
        and (${MARKER_KEYS.map((k) => `${MARKER_COLUMNS[k]} is not null`).join(' or ')})`,
    [initiativeId],
  );
  for (const { id } of rows) await moveMarkers(client, km, id, {});
  return rows.length;
}

// Encrypts each password fingerprint from before with the group's content key, as every new one is.
async function sealPasswords(client: PoolClient, km: MarkerKeys, dekRef: string, initiativeId: string): Promise<number> {
  const targets = [
    { table: 'participants', column: 'password_hash', key: 'id' },
    { table: 'organizer_handover_offers', column: 'outgoing_password_hash', key: 'id' },
    { table: 'organizer_returns', column: 'pending_password_hash', key: 'id' },
  ];
  let sealed = 0;
  for (const t of targets) {
    const { rows } = await client.query<{ id: string; hash: string }>(
      `select ${t.key} as id, ${t.column} as hash from ${t.table} where initiative_id = $1 and ${PLAIN_PASSWORD_HASH(t.column)}`,
      [initiativeId],
    );
    for (const r of rows) {
      await client.query(`update ${t.table} set ${t.column} = $2 where ${t.key} = $1 and ${t.column} = $3`, [r.id, await sealPasswordHash(km, dekRef, r.hash), r.hash]);
    }
    sealed += rows.length;
  }
  return sealed;
}

// Converts every group that is neither under a legal hold nor closing, and counts the rest.
export async function convertAnswerLinks(
  db: Pool,
  km: AnswerKeyManager & MarkerKeys,
  opts: { only?: string[] } = {},
): Promise<ConversionResult> {
  const result: ConversionResult = { groups: 0, rows: 0, joinTimes: 0, markers: 0, passwords: 0, skippedHeld: 0, skippedClosing: 0, failed: 0 };
  const { rows: groups } = opts.only
    ? await db.query<{ id: string }>('select id from initiatives where id = any($1::text[]) order by id', [opts.only])
    : await db.query<{ id: string }>('select id from initiatives order by id');
  for (const { id } of groups) {
    const client = await db.connect();
    try {
      await client.query('begin');
      const { rows } = await client.query<{ content_dek_ref: string; legal_hold: boolean; status: string; close_requested_at: Date | null }>(
        'select content_dek_ref, legal_hold, status, close_requested_at from initiatives where id = $1 for update',
        [id],
      );
      const g = rows[0];
      if (!g) {
        await client.query('rollback');
        continue;
      }
      if (g.legal_hold) {
        await client.query('rollback');
        result.skippedHeld++;
        continue;
      }
      if (g.status === 'closing' || g.close_requested_at !== null) {
        await client.query('rollback');
        result.skippedClosing++;
        continue;
      }
      let derived: Promise<Buffer> | null = null;
      const converted = await convertGroup(client, () => (derived ??= answerLinkKey(km, g.content_dek_ref)), id, km);
      const floored = await floorJoinTimes(client, id);
      const sealed = await sealReadMarkers(client, km, id);
      const passwords = await sealPasswords(client, km, g.content_dek_ref, id);
      await client.query('commit');
      if (converted > 0) result.groups++;
      result.rows += converted;
      result.joinTimes += floored;
      result.markers += sealed;
      result.passwords += passwords;
    } catch {
      await client.query('rollback').catch(() => undefined);
      result.failed++;
    } finally {
      client.release();
    }
  }
  return result;
}
