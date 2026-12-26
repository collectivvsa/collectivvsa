// Whom a message in one of the console's chats names. Names are read from the text on the server and
// matched to the username or support name of somebody who can read that chat. The author and withdrawn
// accounts are never named.
import type { Pool, PoolClient } from 'pg';
import { ROOM_ROLES, type ChatRoom } from './chatRooms.js';

type Queryable = Pool | PoolClient;

const MENTION_RE = /(?:^|[^\w@.-])@([a-zA-Z0-9_.-]{3,32})(?![\w.-])/g;

export function extractOperatorMentions(body: string | null | undefined): string[] {
  if (!body) return [];
  const found = new Set<string>();
  for (const m of body.matchAll(MENTION_RE)) {
    const name = m[1];
    if (name) found.add(name.toLowerCase());
  }
  return [...found];
}

export async function resolveOperatorMentions(
  client: Queryable,
  params: { room: ChatRoom; names: string[]; authorAdminId: string | null },
): Promise<string[]> {
  if (params.names.length === 0) return [];
  const { rows } = await client.query<{ id: string }>(
    `select id
       from admin_accounts
      where revoked_at is null
        and role = any($3::text[])
        and ($2::uuid is null or id <> $2)
        and (
          ($4 and lower(username) = any($1::text[]))
          or (support_display_name is not null and lower(support_display_name) = any($1::text[]))
        )`,
    [params.names, params.authorAdminId, [...ROOM_ROLES[params.room]], params.room !== 'shared'],
  );
  return rows.map((r) => r.id);
}

export async function insertOperatorMentions(client: Queryable, messageId: string, adminIds: string[]): Promise<void> {
  if (adminIds.length === 0) return;
  await client.query(
    `insert into operator_chat_mentions (message_id, admin_id)
     select $1, unnest($2::uuid[])
     on conflict do nothing`,
    [messageId, adminIds],
  );
}

export async function replaceOperatorMentions(client: Queryable, messageId: string, adminIds: string[]): Promise<void> {
  await client.query('delete from operator_chat_mentions where message_id = $1', [messageId]);
  await insertOperatorMentions(client, messageId, adminIds);
}

export type OperatorReferenceKind = 'reply' | 'mention';

export interface OperatorReferenceEntry {
  messageId: string;
  createdAt: string;
  kind: OperatorReferenceKind;
}

export const MAX_OPERATOR_REFERENCES = 50;

const markColumn = (room: ChatRoom): 'refs_chat_at' | 'refs_shared_chat_at' => (room === 'shared' ? 'refs_shared_chat_at' : 'refs_chat_at');

// Replies to an account's messages in one chat and mentions of them there since they last cleared them,
// oldest first, at most 50 listed. Clearing moves that chat's mark to now.
export async function listOperatorReferences(
  client: Queryable,
  room: ChatRoom,
  adminId: string,
): Promise<{ entries: OperatorReferenceEntry[]; total: number; dismissedAt: string | null }> {
  const markRes = await client.query<{ mark: Date | null }>(
    `select ${markColumn(room)} as mark from admin_accounts where id = $1`,
    [adminId],
  );
  const since = markRes.rows[0]?.mark ?? null;

  const arms = `
    select child.id, child.created_at, 'reply' as kind
      from operator_chat_messages child
      join operator_chat_messages parent on parent.id = child.reply_to_message_id
     where parent.admin_id = $1::uuid
       and child.room = $3 and parent.room = $3
       and child.admin_id is distinct from $1::uuid
       and ($2::timestamptz is null or child.created_at > $2::timestamptz)
    union all
    select m.id, m.created_at, 'mention' as kind
      from operator_chat_messages m
      join operator_chat_mentions mm on mm.message_id = m.id
     where mm.admin_id = $1::uuid
       and m.room = $3
       and m.admin_id is distinct from $1::uuid
       and ($2::timestamptz is null or m.created_at > $2::timestamptz)`;
  const params = [adminId, since, room];

  const { rows } = await client.query<{ id: string; created_at: Date; kind: OperatorReferenceKind }>(
    `with refs as (${arms}),
     deduped as (select distinct on (id) id, created_at, kind from refs order by id, kind)
     select id, created_at, kind from deduped order by created_at asc, id asc limit ${MAX_OPERATOR_REFERENCES}`,
    params,
  );
  const countRes = await client.query<{ count: string }>(
    `with refs as (${arms}) select count(distinct id) as count from refs`,
    params,
  );

  return {
    entries: rows.map((r) => ({ messageId: r.id, createdAt: r.created_at.toISOString(), kind: r.kind })),
    total: Number(countRes.rows[0]?.count ?? 0),
    dismissedAt: since ? since.toISOString() : null,
  };
}

export async function dismissOperatorReferences(client: Queryable, room: ChatRoom, adminId: string): Promise<void> {
  const mark = markColumn(room);
  await client.query(
    `update admin_accounts set ${mark} = greatest(coalesce(${mark}, now()), now()) where id = $1`,
    [adminId],
  );
}
