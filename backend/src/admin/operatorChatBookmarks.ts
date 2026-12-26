// Bookmarks on messages in the console's chats: private ones only their owner sees, and shared ones anybody
// who reads that chat can add, rename or remove. At most one shared bookmark per chat is high priority.
import type { Pool } from 'pg';
import type { ChatRoom } from './chatRooms.js';

export type OperatorBookmarkScope = 'private' | 'shared';

export interface OperatorBookmark {
  messageId: string;
  name: string;
  scope: OperatorBookmarkScope;
  mine: boolean;
  highPriority: boolean;
  createdAt: string;
}

export const MAX_OPERATOR_BOOKMARK_NAME = 80;

const OPERATOR_BOOKMARK_LOCK = 778_201;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function messageExists(pool: Pool, room: ChatRoom, messageId: string): Promise<boolean> {
  if (!UUID_RE.test(messageId)) return false;
  const { rowCount } = await pool.query('select 1 from operator_chat_messages where id = $1 and room = $2', [messageId, room]);
  return (rowCount ?? 0) > 0;
}

export async function setOperatorChatBookmark(
  pool: Pool,
  params: { room: ChatRoom; messageId: string; adminId: string; name: string; scope: OperatorBookmarkScope; highPriority?: boolean },
): Promise<OperatorBookmark | null> {
  if (!(await messageExists(pool, params.room, params.messageId))) return null;
  const { messageId, adminId, name } = params;
  const scope = params.scope;
  const high = params.highPriority === true && scope === 'shared';

  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock($1)', [OPERATOR_BOOKMARK_LOCK]);

    let createdAt: Date | undefined;
    if (scope === 'private') {
      const upd = await client.query<{ created_at: Date }>(
        "update operator_chat_bookmarks set name = $3 where message_id = $1 and scope = 'private' and owner_admin_id = $2 returning created_at",
        [messageId, adminId, name],
      );
      createdAt = upd.rows[0]?.created_at;
      if ((upd.rowCount ?? 0) === 0) {
        const ins = await client.query<{ created_at: Date }>(
          "insert into operator_chat_bookmarks (message_id, scope, owner_admin_id, name, high_priority) values ($1, 'private', $2, $3, false) returning created_at",
          [messageId, adminId, name],
        );
        createdAt = ins.rows[0]?.created_at;
      }
    } else {
      const upd = await client.query<{ created_at: Date }>(
        "update operator_chat_bookmarks set name = $2, high_priority = $3 where message_id = $1 and scope = 'shared' returning created_at",
        [messageId, name, high],
      );
      createdAt = upd.rows[0]?.created_at;
      if ((upd.rowCount ?? 0) === 0) {
        const ins = await client.query<{ created_at: Date }>(
          "insert into operator_chat_bookmarks (message_id, scope, owner_admin_id, name, high_priority) values ($1, 'shared', null, $2, $3) returning created_at",
          [messageId, name, high],
        );
        createdAt = ins.rows[0]?.created_at;
      }
      if (high) {
        await client.query(
          `update operator_chat_bookmarks b set high_priority = false
             from operator_chat_messages m
            where m.id = b.message_id and m.room = $2 and b.scope = 'shared' and b.high_priority and b.message_id <> $1`,
          [messageId, params.room],
        );
      }
    }

    await client.query('commit');
    return { messageId, name, scope, mine: true, highPriority: high, createdAt: (createdAt ?? new Date()).toISOString() };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function removeOperatorChatBookmark(
  pool: Pool,
  params: { room: ChatRoom; messageId: string; adminId: string; scope: OperatorBookmarkScope },
): Promise<boolean> {
  if (!(await messageExists(pool, params.room, params.messageId))) return false;
  const result =
    params.scope === 'private'
      ? await pool.query("delete from operator_chat_bookmarks where message_id = $1 and scope = 'private' and owner_admin_id = $2", [params.messageId, params.adminId])
      : await pool.query("delete from operator_chat_bookmarks where message_id = $1 and scope = 'shared'", [params.messageId]);
  return (result.rowCount ?? 0) > 0;
}

export async function bookmarksForOperator(pool: Pool, room: ChatRoom, adminId: string): Promise<OperatorBookmark[]> {
  const { rows } = await pool.query<{ message_id: string; scope: OperatorBookmarkScope; name: string; high_priority: boolean; created_at: Date }>(
    `select b.message_id, b.scope, b.name, b.high_priority, b.created_at
     from operator_chat_bookmarks b join operator_chat_messages m on m.id = b.message_id and m.room = $2
     where b.scope = 'shared' or (b.scope = 'private' and b.owner_admin_id = $1)
     order by b.created_at, b.message_id`,
    [adminId, room],
  );
  return rows.map((r) => ({
    messageId: r.message_id,
    name: r.name,
    scope: r.scope,
    mine: true,
    highPriority: r.high_priority,
    createdAt: r.created_at.toISOString(),
  }));
}
