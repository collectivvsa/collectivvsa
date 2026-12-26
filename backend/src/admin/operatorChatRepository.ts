// The console's three chats: the operators' own, the labor organizers' own, and the one they share.
// Messages are stored in plain text and linked to no group or member, with replies, mentions and search.
// Every read and write names its room, and a message is found only in the room it was written in.
import type { Pool } from 'pg';
import { adminAvatarRef } from './avatarRef.js';
import { toAdminRole, type AdminRole } from './repository.js';
import type { ChatRoom } from './chatRooms.js';
import {
  extractOperatorMentions,
  insertOperatorMentions,
  replaceOperatorMentions,
  resolveOperatorMentions,
} from './operatorChatMentions.js';
import {
  SEARCH_MAX_MATCHES,
  matchesNeedle,
  snippetAround,
  type SearchCursor,
  type SearchMatch,
  type SearchPage,
} from '../search/repository.js';

export interface OperatorChatAuthor {
  adminId: string | null;
  displayName: string;
  avatar: string | null;
  emblemColor: string | null;
  role: AdminRole | null;
}

export interface OperatorChatReplyRef {
  id: string;
  author: OperatorChatAuthor;
  createdAt: string;
}

export interface OperatorChatMessage {
  id: string;
  body: string;
  createdAt: string;
  author: OperatorChatAuthor;
  own: boolean;
  replyTo: OperatorChatReplyRef | null;
  replyCount: number;
  mentions: string[];
}

export const OPERATOR_CHAT_MAX_LIMIT = 100;
export const OPERATOR_CHAT_MAX_BODY = 4000;
export const OPERATOR_CHAT_MAX_REPLIES = 500;

function toAuthor(room: ChatRoom, r: {
  admin_id: string | null;
  username: string | null;
  support_display_name: string | null;
  support_avatar: string | null;
  support_emblem_color: string | null;
  role: string | null;
}): OperatorChatAuthor {
  return {
    adminId: r.admin_id,
    displayName: r.support_display_name ?? (room === 'shared' ? '' : (r.username ?? 'Operator')),
    avatar: adminAvatarRef(r.support_avatar, r.admin_id),
    emblemColor: r.support_emblem_color,
    role: r.admin_id === null ? null : toAdminRole(r.role),
  };
}

const MESSAGE_SELECT = `
  m.id, m.room, m.body, m.created_at, m.admin_id, m.reply_to_message_id,
  a.username, a.support_display_name, a.support_avatar, a.support_emblem_color, a.role,
  rp.created_at as parent_created_at,
  ra.id as parent_admin_id, ra.username as parent_username, ra.support_display_name as parent_display_name,
  ra.support_avatar as parent_support_avatar, ra.support_emblem_color as parent_support_emblem_color, ra.role as parent_role,
  (select count(*) from operator_chat_messages c where c.reply_to_message_id = m.id and c.room = m.room)::int as reply_count,
  -- The names this message resolved. Built with the same coalesce(support_display_name, username)
  -- the author mapping uses, so what comes back is what the reader was shown and would have typed. In
  -- the shared chat only chosen names resolve (operatorChatMentions.ts), so no username is among them.
  -- (No backticks in this comment: MESSAGE_SELECT is a template literal, and one ends the string.)
  (select coalesce(array_agg(coalesce(ma.support_display_name, ma.username) order by ma.username), '{}')
     from operator_chat_mentions mm
     join admin_accounts ma on ma.id = mm.admin_id
    where mm.message_id = m.id) as mention_names
  from operator_chat_messages m
  left join admin_accounts a on a.id = m.admin_id
  left join operator_chat_messages rp on rp.id = m.reply_to_message_id and rp.room = m.room
  left join admin_accounts ra on ra.id = rp.admin_id`;

interface MessageRow {
  mention_names: string[];
  id: string;
  room: ChatRoom;
  body: string;
  created_at: Date;
  admin_id: string | null;
  reply_to_message_id: string | null;
  username: string | null;
  support_display_name: string | null;
  support_avatar: string | null;
  support_emblem_color: string | null;
  role: string | null;
  parent_created_at: Date | null;
  parent_admin_id: string | null;
  parent_username: string | null;
  parent_display_name: string | null;
  parent_support_avatar: string | null;
  parent_support_emblem_color: string | null;
  parent_role: string | null;
  reply_count: number;
}

function mapMessage(r: MessageRow, viewerAdminId: string): OperatorChatMessage {
  return {
    id: r.id,
    body: r.body,
    createdAt: r.created_at.toISOString(),
    author: toAuthor(r.room, r),
    own: r.admin_id === viewerAdminId,
    replyTo:
      r.reply_to_message_id && r.parent_created_at
        ? {
            id: r.reply_to_message_id,
            createdAt: r.parent_created_at.toISOString(),
            author: toAuthor(r.room, {
              admin_id: r.parent_admin_id,
              username: r.parent_username,
              support_display_name: r.parent_display_name,
              support_avatar: r.parent_support_avatar,
              support_emblem_color: r.parent_support_emblem_color,
              role: r.parent_role,
            }),
          }
        : null,
    replyCount: r.reply_count,
    mentions: r.mention_names ?? [],
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Posts a message as the signed-in account, and records whom it names.
export async function postOperatorChatMessage(pool: Pool, room: ChatRoom, adminId: string, body: string, replyToMessageId?: string | null): Promise<string> {
  const replyTo = replyToMessageId && UUID_RE.test(replyToMessageId) ? replyToMessageId : null;
  try {
    const { rows } = await pool.query<{ id: string }>(
      `insert into operator_chat_messages (room, admin_id, body, reply_to_message_id)
       values ($1, $2, $3, (select p.id from operator_chat_messages p where p.id = $4 and p.room = $1)) returning id`,
      [room, adminId, body, replyTo],
    );
    const row = rows[0];
    if (!row) throw new Error('Failed to insert operator chat message');
    await insertOperatorMentions(
      pool,
      row.id,
      await resolveOperatorMentions(pool, { room, names: extractOperatorMentions(body), authorAdminId: adminId }),
    );
    return row.id;
  } catch (err) {
    if (replyTo !== null && (err as { code?: string }).code === '23503') {
      const { rows } = await pool.query<{ id: string }>(
        'insert into operator_chat_messages (room, admin_id, body, reply_to_message_id) values ($1, $2, $3, null) returning id',
        [room, adminId, body],
      );
      const row = rows[0];
      if (!row) throw new Error('Failed to insert operator chat message');
      await insertOperatorMentions(
        pool,
        row.id,
        await resolveOperatorMentions(pool, { room, names: extractOperatorMentions(body), authorAdminId: adminId }),
      );
      return row.id;
    }
    throw err;
  }
}

// An account can change or delete only its own messages. A change also updates whom the message names.
export async function editOperatorChatMessage(pool: Pool, room: ChatRoom, id: string, adminId: string, body: string): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  const result = await pool.query('update operator_chat_messages set body = $3 where id = $1 and admin_id = $2 and room = $4', [id, adminId, body, room]);
  if ((result.rowCount ?? 0) === 0) return false;
  await replaceOperatorMentions(
    pool,
    id,
    await resolveOperatorMentions(pool, { room, names: extractOperatorMentions(body), authorAdminId: adminId }),
  );
  return true;
}

export async function deleteOperatorChatMessage(pool: Pool, room: ChatRoom, id: string, adminId: string): Promise<boolean> {
  if (!UUID_RE.test(id)) return false;
  const result = await pool.query('delete from operator_chat_messages where id = $1 and admin_id = $2 and room = $3', [id, adminId, room]);
  return (result.rowCount ?? 0) > 0;
}

export async function listOperatorChatMessages(
  pool: Pool,
  room: ChatRoom,
  viewerAdminId: string,
  opts: { limit: number; before?: { createdAt: string; id: string }; after?: { createdAt: string; id: string } },
): Promise<OperatorChatMessage[]> {
  const limit = Math.min(Math.max(1, opts.limit), OPERATOR_CHAT_MAX_LIMIT);
  const params: unknown[] = [limit, room];
  let keyset = '';
  const after = opts.after && UUID_RE.test(opts.after.id) ? opts.after : undefined;
  if (!after && opts.before && UUID_RE.test(opts.before.id)) {
    keyset = 'and (m.created_at < $3 or (m.created_at = $3 and m.id < $4))';
    params.push(opts.before.createdAt, opts.before.id);
  } else if (after) {
    keyset = 'and (m.created_at > $3 or (m.created_at = $3 and m.id > $4)) and m.id <> $4';
    params.push(after.createdAt, after.id);
  }
  const { rows } = await pool.query<MessageRow>(
    `select ${MESSAGE_SELECT}
     where m.room = $2 ${keyset}
     order by m.created_at ${after ? 'asc' : 'desc'}, m.id ${after ? 'asc' : 'desc'}
     limit $1`,
    params,
  );
  const page = after ? rows.reverse() : rows;
  return page.map((r) => mapMessage(r, viewerAdminId));
}

export async function getOperatorChatMessage(pool: Pool, room: ChatRoom, id: string, viewerAdminId: string): Promise<OperatorChatMessage | null> {
  if (!UUID_RE.test(id)) return null;
  const { rows } = await pool.query<MessageRow>(`select ${MESSAGE_SELECT} where m.id = $1 and m.room = $2`, [id, room]);
  const row = rows[0];
  return row ? mapMessage(row, viewerAdminId) : null;
}

export async function listRepliesToOperatorChatMessage(pool: Pool, room: ChatRoom, parentId: string, viewerAdminId: string): Promise<OperatorChatMessage[]> {
  if (!UUID_RE.test(parentId)) return [];
  const { rows } = await pool.query<MessageRow>(
    `select ${MESSAGE_SELECT} where m.reply_to_message_id = $1 and m.room = $2 order by m.created_at asc, m.id asc limit ${OPERATOR_CHAT_MAX_REPLIES}`,
    [parentId, room],
  );
  return rows.map((r) => mapMessage(r, viewerAdminId));
}

// Search reads up to 5,000 messages per request and matches them in memory. No search index is kept,
// and the search words are not stored.
export const OPERATOR_CHAT_SEARCH_BATCH = 5000;

export async function searchOperatorChatMessages(
  pool: Pool,
  room: ChatRoom,
  params: { query: string; cursor: SearchCursor | null; batch?: number },
): Promise<SearchPage | null> {
  const cursor = params.cursor;
  if (cursor && !UUID_RE.test(cursor.id)) return null;

  const batch = params.batch ?? OPERATOR_CHAT_SEARCH_BATCH;
  const values: unknown[] = [batch, room];
  let keyset = '';
  if (cursor) {
    keyset = 'and (m.created_at < $3 or (m.created_at = $3 and m.id < $4))';
    values.push(cursor.createdAt, cursor.id);
  }
  const { rows } = await pool.query<{ id: string; created_at: Date; body: string }>(
    `select m.id, m.created_at, m.body from operator_chat_messages m
     where m.room = $2 ${keyset}
     order by m.created_at desc, m.id desc
     limit $1`,
    values,
  );

  const matches: SearchMatch[] = [];
  let scanned = 0;
  for (const row of rows) {
    if (matches.length >= SEARCH_MAX_MATCHES) break;
    scanned += 1;
    if (matchesNeedle(row.body, params.query)) {
      matches.push({
        id: row.id,
        createdAt: row.created_at.toISOString(),
        field: 'content',
        snippet: snippetAround(row.body, params.query),
      });
    }
  }

  const last = rows[scanned - 1];
  const exhausted = rows.length < batch && scanned === rows.length;
  return {
    matches,
    scanned,
    scannedBackTo: last ? last.created_at.toISOString() : null,
    cursor: exhausted || !last ? null : { createdAt: last.created_at.toISOString(), id: last.id },
  };
}
