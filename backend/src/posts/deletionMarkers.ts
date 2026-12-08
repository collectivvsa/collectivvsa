// Records for the organizer when a co-organizer deletes someone else's post. A record holds who deleted
// it, the channel and when the post was written, never the post's words, its ID or its author.
import type { PostAudience } from './repository.js';
import type { Pool, PoolClient } from 'pg';
import { sealedNameOf, type SealedName } from '../participants/username.js';

type Queryable = Pool | PoolClient;

async function decryptName(
  km: { unwrapDek(ref: string, blob: Buffer): Promise<string> },
  dekRef: string,
  enc: Buffer | null,
): Promise<string | null> {
  if (!enc) return null;
  try {
    return await km.unwrapDek(dekRef, enc);
  } catch {
    return null;
  }
}

export interface PostDeletionMarker {
  id: string;
  deletedByName: string | null;
  deletedBy: SealedName | null;
  deletedByHandle: string | null;
  postCreatedAt: Date;
  audience: PostAudience;
}

export const POST_DELETION_PAGE = 50;

export interface PostDeletionPage {
  markers: PostDeletionMarker[];
  total: number;
}

// Written in the same transaction as the deletion. Nothing is recorded for the organizer's own deletions
// or for anyone deleting their own post.
export async function recordPostDeletion(
  client: PoolClient,
  entry: {
    initiativeId: string;
    deletedByParticipantId: string | null;
    postAuthorParticipantId: string | null;
    postCreatedAt: Date;
    audience: PostAudience;
  },
): Promise<void> {
  if (!entry.deletedByParticipantId) return;
  if (entry.deletedByParticipantId === entry.postAuthorParticipantId) return;
  await client.query(
    `insert into post_deletions (initiative_id, deleted_by_participant_id, post_created_at, audience)
     values ($1, $2, $3, $4)`,
    [entry.initiativeId, entry.deletedByParticipantId, entry.postCreatedAt, entry.audience],
  );
}

// A page of records, newest first, with the total. The deleter is shown by their display name, decrypted
// with the content key, by their sealed name, and by their handle, which is sent even before their name is
// sealed. All three are empty once that member has left.
export async function listPostDeletions(
  db: Queryable,
  initiativeId: string,
  km: { unwrapDek(ref: string, blob: Buffer): Promise<string> },
  limit = POST_DELETION_PAGE,
  before?: { postCreatedAt: Date; id: string },
): Promise<PostDeletionPage> {
  const { rows } = await db.query<{
    id: string;
    post_created_at: Date;
    audience: PostAudience;
    username_enc: Buffer | null;
    handle: string | null;
    username_sealed: Buffer | null;
    username_hash_enc: Buffer | null;
    content_dek_ref: string;
    total: string;
  }>(
    `select d.id, d.post_created_at, d.audience, p.username_enc, p.handle, p.username_sealed, p.username_hash_enc, i.content_dek_ref,
            count(*) over () as total
       from post_deletions d
       join initiatives i on i.id = d.initiative_id
       left join participants p on p.id = d.deleted_by_participant_id
      where d.initiative_id = $1
        ${before ? 'and (d.post_created_at < $3 or (d.post_created_at = $3 and d.id < $4))' : ''}
      order by d.post_created_at desc, d.id desc
      limit $2`,
    before ? [initiativeId, limit, before.postCreatedAt, before.id] : [initiativeId, limit],
  );
  const markers = await Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      deletedByName: await decryptName(km, r.content_dek_ref, r.username_enc),
      deletedBy: await sealedNameOf(km, r.content_dek_ref, r.handle, r.username_sealed, r.username_hash_enc),
      deletedByHandle: r.handle,
      postCreatedAt: r.post_created_at,
      audience: r.audience,
    })),
  );
  const first = rows[0];
  return { markers, total: first ? Number(first.total) : 0 };
}

// Dismissing a record deletes it, one at a time or all of a group's at once.
export async function dismissPostDeletion(db: Queryable, initiativeId: string, markerId: string): Promise<boolean> {
  const result = await db.query('delete from post_deletions where id = $1 and initiative_id = $2', [
    markerId,
    initiativeId,
  ]);
  return (result.rowCount ?? 0) > 0;
}

export async function dismissAllPostDeletions(db: Queryable, initiativeId: string): Promise<number> {
  const result = await db.query('delete from post_deletions where initiative_id = $1', [initiativeId]);
  return result.rowCount ?? 0;
}
