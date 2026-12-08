// Operator broadcasts: one message from the operators to every member of every group, linked to no
// group or member. Each shows its author's current support name, avatar and emblem colour.
import type { Pool, PoolClient } from 'pg';
import { adminAvatarRefSql } from '../admin/avatarRef.js';

type Queryable = Pool | PoolClient;

export type BroadcastLevel = 'info' | 'warning';

export interface Broadcast {
  id: string;
  body: string;
  level: BroadcastLevel;
  active: boolean;
  expiresAt: string | null;
  createdAt: string;
  authorDisplayName: string | null;
  authorAvatar: string | null;
  authorEmblemColor: string | null;
}

export const DEFAULT_BROADCASTS_LIMIT = 100;
export const MAX_BROADCASTS_LIMIT = 200;

interface BroadcastRow {
  id: string;
  body: string;
  level: BroadcastLevel;
  active: boolean;
  expires_at: Date | null;
  created_at: Date;
  author_display_name: string | null;
  author_avatar: string | null;
  author_emblem_color: string | null;
}

function toBroadcast(r: BroadcastRow): Broadcast {
  return {
    id: r.id,
    body: r.body,
    level: r.level,
    active: r.active,
    expiresAt: r.expires_at ? r.expires_at.toISOString() : null,
    createdAt: r.created_at.toISOString(),
    authorDisplayName: r.author_display_name,
    authorAvatar: r.author_avatar,
    authorEmblemColor: r.author_emblem_color,
  };
}

const SELECT_COLS = `b.id, b.body, b.level, b.active, b.expires_at, b.created_at,
                     a.support_display_name as author_display_name,
                     -- RESOLVED, not raw. A bare 'custom' sentinel renders as the default avatar,
                     -- which is somebody else's face on a message from the whole platform. This
                     -- column existed unused until the banner started drawing it (2026-10-03).
                     ${adminAvatarRefSql('a')} as author_avatar,
                     a.support_emblem_color as author_emblem_color`;

export async function createBroadcast(
  client: Queryable,
  input: { adminId: string; body: string; level: BroadcastLevel; expiresAt: string | null },
): Promise<{ id: string; createdAt: string }> {
  const { rows } = await client.query<{ id: string; created_at: Date }>(
    `insert into operator_broadcasts (admin_id, body, level, expires_at)
     values ($1, $2, $3, $4) returning id, created_at`,
    [input.adminId, input.body, input.level, input.expiresAt],
  );
  const row = rows[0];
  if (!row) throw new Error('Failed to insert broadcast');
  return { id: row.id, createdAt: row.created_at.toISOString() };
}

export async function getBroadcastById(client: Queryable, id: string): Promise<Broadcast | null> {
  const { rows } = await client.query<BroadcastRow>(
    `select ${SELECT_COLS} from operator_broadcasts b
     left join admin_accounts a on a.id = b.admin_id
     where b.id = $1`,
    [id],
  );
  return rows[0] ? toBroadcast(rows[0]) : null;
}

// The broadcasts members see: active and not expired.
export async function listActiveBroadcasts(client: Queryable): Promise<Broadcast[]> {
  const { rows } = await client.query<BroadcastRow>(
    `select ${SELECT_COLS} from operator_broadcasts b
     left join admin_accounts a on a.id = b.admin_id
     where b.active and (b.expires_at is null or b.expires_at > now())
     order by b.created_at desc`,
  );
  return rows.map(toBroadcast);
}

export async function listBroadcastsForAdmin(
  client: Queryable,
  opts?: { limit?: number; offset?: number },
): Promise<{ broadcasts: Broadcast[]; hasMore: boolean }> {
  const limit = opts?.limit ?? DEFAULT_BROADCASTS_LIMIT;
  const offset = opts?.offset ?? 0;
  const { rows } = await client.query<BroadcastRow>(
    `select ${SELECT_COLS} from operator_broadcasts b
     left join admin_accounts a on a.id = b.admin_id
     order by b.created_at desc
     limit $1 offset $2`,
    [limit + 1, offset],
  );
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return { broadcasts: page.map(toBroadcast), hasMore };
}

// Retracting keeps the broadcast and hides it from members. It can be restored.
export async function setBroadcastActive(client: Queryable, id: string, active: boolean): Promise<Broadcast | null> {
  const { rowCount } = await client.query('update operator_broadcasts set active = $2 where id = $1', [id, active]);
  if (!rowCount) return null;
  return getBroadcastById(client, id);
}

// What the notification sender reads to send a broadcast: its text, whether it is active and when it
// expires. Not its author.
export async function getBroadcastForDigest(
  client: Queryable,
  id: string,
): Promise<{ body: string; active: boolean; expiresAt: Date | null } | null> {
  const { rows } = await client.query<{ body: string; active: boolean; expires_at: Date | null }>(
    'select body, active, expires_at from operator_broadcasts where id = $1',
    [id],
  );
  const r = rows[0];
  return r ? { body: r.body, active: r.active, expiresAt: r.expires_at } : null;
}
