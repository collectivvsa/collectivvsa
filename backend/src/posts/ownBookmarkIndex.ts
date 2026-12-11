// Which posts a member holds a private bookmark on, kept as one value encrypted with the group's content
// key, so their own bookmarks are found without making their fingerprint for every post in the group.
import type { Pool, PoolClient } from 'pg';
import { answerSeat, seatLink, type AnswerKeyManager } from '../participants/answerLink.js';

type Queryable = Pool | PoolClient;
export interface IndexKeys extends AnswerKeyManager {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
  unwrapDek(dekRef: string, wrapped: Buffer): Promise<string>;
}

function opened(raw: string): string[] {
  const parsed = JSON.parse(raw) as { posts?: unknown };
  return Array.isArray(parsed.posts) ? parsed.posts.filter((p): p is string => typeof p === 'string') : [];
}

export async function indexedBookmarkPosts(db: Queryable, km: Pick<IndexKeys, 'unwrapDek'>, participantId: string): Promise<string[] | null> {
  const { rows } = await db.query<{ bookmark_posts_enc: Buffer | null; content_dek_ref: string }>(
    `select p.bookmark_posts_enc, i.content_dek_ref from participants p join initiatives i on i.id = p.initiative_id where p.id = $1`,
    [participantId],
  );
  const row = rows[0];
  if (!row?.bookmark_posts_enc) return null;
  return km.unwrapDek(row.content_dek_ref, row.bookmark_posts_enc).then(opened).catch(() => null);
}

async function scannedBookmarkPosts(db: Queryable, km: AnswerKeyManager, participantId: string): Promise<string[]> {
  const seat = await answerSeat(db, km, participantId);
  if (!seat) return [];
  const { rows: posts } = await db.query<{ post_id: string }>(
    `select distinct b.post_id from post_bookmarks b join posts p on p.id = b.post_id
      where p.initiative_id = $1 and b.owner_link is not null`,
    [seat.initiativeId],
  );
  if (posts.length === 0) return [];
  const { rows } = await db.query<{ post_id: string }>(
    'select distinct post_id from post_bookmarks where owner_link = any($1::text[])',
    [posts.map((r) => seatLink(seat, 'bookmark', r.post_id))],
  );
  return rows.map((r) => r.post_id);
}

export async function ownBookmarkedPosts(db: Queryable, km: Pick<IndexKeys, 'unwrapDek' | 'deriveDekSubkey'>, participantId: string): Promise<string[]> {
  return (await indexedBookmarkPosts(db, km, participantId)) ?? scannedBookmarkPosts(db, km, participantId);
}

export async function noteOwnBookmarks(
  client: Queryable,
  km: IndexKeys,
  participantId: string,
  change: { add?: string[]; remove?: string[] },
  opts: { fromNothing?: boolean } = {},
): Promise<void> {
  const { rows } = await client.query<{ bookmark_posts_enc: Buffer | null; content_dek_ref: string }>(
    `select p.bookmark_posts_enc, i.content_dek_ref from participants p join initiatives i on i.id = p.initiative_id
      where p.id = $1 for update of p`,
    [participantId],
  );
  const row = rows[0];
  if (!row) return;
  const current = row.bookmark_posts_enc
    ? await km.unwrapDek(row.content_dek_ref, row.bookmark_posts_enc).then(opened).catch(() => null)
    : null;
  const posts = new Set(current ?? (opts.fromNothing ? [] : await scannedBookmarkPosts(client, km, participantId)));
  for (const p of change.add ?? []) posts.add(p);
  for (const p of change.remove ?? []) posts.delete(p);
  await client.query('update participants set bookmark_posts_enc = $2 where id = $1', [
    participantId,
    await km.wrapDek(row.content_dek_ref, JSON.stringify({ posts: [...posts].sort() })),
  ]);
}
