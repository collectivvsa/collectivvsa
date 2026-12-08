// Bookmarks on posts. A private bookmark is seen only by its maker, and the group's shared bookmark by
// everyone who reads that channel. Names are stored encrypted with the content key, and the app can seal
// them in the browser first.
import type { PostAudience } from './repository.js';
import type { Pool, PoolClient } from 'pg';
import type { ApiKeyManager, NotificationWorkerKeyManager } from '../secrets/keyManager.js';

type Queryable = Pool | PoolClient;

type BookmarkKeyManager = Pick<ApiKeyManager, 'wrapDek'> & Pick<NotificationWorkerKeyManager, 'unwrapDek'>;

export type BookmarkScope = 'private' | 'global';

export interface BookmarkViewer {
  role: 'organizer' | 'participant';
  subjectId: string;
  isLead?: boolean;
  canReadVerified?: boolean;
}

export interface Bookmark {
  postId: string;
  name: string;
  scope: BookmarkScope;
  mine: boolean;
  highPriority: boolean;
  createdAt: Date;
  nameSealed?: true;
  audience: PostAudience;
  postCreatedAt: Date;
}

export const MAX_BOOKMARK_NAME = 80;

async function contentDekRefForPost(client: Queryable, postId: string): Promise<string | null> {
  const { rows } = await client.query<{ content_dek_ref: string }>(
    'select i.content_dek_ref from initiatives i join posts p on p.initiative_id = i.id where p.id = $1',
    [postId],
  );
  return rows[0]?.content_dek_ref ?? null;
}

// A shared bookmark belongs to the group, one per post, and is stored without its maker, so it does not
// record which of the organizers made it. A member's private bookmark is stored under their member ID.
function ownerMatch(viewer: BookmarkViewer, scope: BookmarkScope): { sql: string; params: unknown[] } {
  if (scope === 'global') {
    return {
      sql: `scope = $2 and owner_role = 'organizer' and owner_participant_id is null`,
      params: ['global'],
    };
  }
  if (viewer.role === 'participant') {
    return { sql: `scope = 'private' and owner_role = 'participant' and owner_participant_id = $2`, params: [viewer.subjectId] };
  }
  return { sql: `scope = $2 and owner_role = 'organizer'`, params: ['private'] };
}

function readableChannels(viewer: BookmarkViewer): PostAudience[] {
  const canReadRoom = viewer.isLead ?? viewer.role === 'organizer';
  const canReadVerifiedChat = viewer.canReadVerified === true || canReadRoom;
  return ['all', ...(canReadRoom ? ['leads' as const] : []), ...(canReadVerifiedChat ? ['verified' as const] : [])];
}

export interface OwnPlainBookmarkName {
  postId: string;
  channel: PostAudience;
  name: string;
  createdAt: Date;
}

// The caller's own private bookmarks whose names are not yet sealed, for their own app to seal to their
// own key, and the write that stores the sealed name. Only their own, in channels they read now.
export async function ownPlainBookmarkNames(
  client: Queryable,
  initiativeId: string,
  viewer: BookmarkViewer,
  km: Pick<NotificationWorkerKeyManager, 'unwrapDek'>,
): Promise<OwnPlainBookmarkName[]> {
  const owner = ownerMatch(viewer, 'private');
  const channels = readableChannels(viewer);
  const { rows } = await client.query<{ post_id: string; audience: PostAudience; name_enc: Buffer; created_at: Date; content_dek_ref: string }>(
    `with own as (select post_id, name_enc, created_at from post_bookmarks where ${owner.sql} and not name_sealed)
     select own.post_id, p.audience, own.name_enc, own.created_at, i.content_dek_ref
       from own
       join posts p on p.id = own.post_id
       join initiatives i on i.id = p.initiative_id
      where p.initiative_id = $1 and p.audience = any($3::text[])
      order by own.created_at, own.post_id`,
    [initiativeId, ...owner.params, channels],
  );
  const out: OwnPlainBookmarkName[] = [];
  for (const r of rows) {
    const name = await km.unwrapDek(r.content_dek_ref, r.name_enc).catch(() => null);
    if (name) out.push({ postId: r.post_id, channel: r.audience, name, createdAt: r.created_at });
  }
  return out;
}

export async function writeOwnBookmarkNameSealed(client: Queryable, viewer: BookmarkViewer, postId: string, nameEnc: Buffer): Promise<boolean> {
  const owner = ownerMatch(viewer, 'private');
  const res = await client.query(
    `update post_bookmarks set name_enc = $3, name_sealed = true where post_id = $1 and ${owner.sql} and not name_sealed`,
    [postId, ...owner.params, nameEnc],
  );
  return (res.rowCount ?? 0) === 1;
}

// Creates or renames a bookmark. Anyone who is not one of the organizers gets a private one. A sealed name
// is never replaced by a plain one, and pinning a shared bookmark unpins any other in the same channel.
export async function setBookmark(
  client: Queryable,
  params: { postId: string; viewer: BookmarkViewer; name: string; scope: BookmarkScope; highPriority?: boolean; nameSealed?: boolean },
  km: BookmarkKeyManager,
): Promise<Bookmark | null | 'sealed_text_required'> {
  const isLead = params.viewer.isLead ?? params.viewer.role === 'organizer';
  const scope: BookmarkScope = isLead ? params.scope : 'private';
  const dekRef = await contentDekRefForPost(client, params.postId);
  if (!dekRef) return null;
  const nameEnc = await km.wrapDek(dekRef, params.name);
  const match = ownerMatch(params.viewer, scope);
  const sealed = params.nameSealed === true;
  const { rows: existing } = await client.query<{ name_sealed: boolean }>(
    `select name_sealed from post_bookmarks where post_id = $1 and ${match.sql}`,
    [params.postId, match.params[0]],
  );
  const storedSealed = existing[0]?.name_sealed === true;
  if (storedSealed && !sealed) return 'sealed_text_required';
  const high = params.highPriority === true && scope === 'global';

  const updated = await client.query<{ created_at: Date }>(
    `update post_bookmarks set name_enc = $3, high_priority = $4, name_sealed = $5 where post_id = $1 and ${match.sql} returning created_at`,
    [params.postId, match.params[0], nameEnc, high, sealed],
  );
  let createdAt = updated.rows[0]?.created_at;
  if ((updated.rowCount ?? 0) === 0) {
    const inserted = await client.query<{ created_at: Date }>(
      `insert into post_bookmarks (post_id, scope, owner_role, owner_participant_id, name_enc, high_priority, name_sealed)
       values ($1, $2, $3, $4, $5, $6, $7) returning created_at`,
      [
        params.postId,
        scope,
        scope === 'global' ? 'organizer' : params.viewer.role,
        scope === 'private' && params.viewer.role === 'participant' ? params.viewer.subjectId : null,
        nameEnc,
        high,
        sealed,
      ],
    );
    createdAt = inserted.rows[0]?.created_at;
  }
  if (high) {
    await client.query(
      `update post_bookmarks set high_priority = false
       where high_priority = true
         and post_id in (
           select id from posts
            where initiative_id = (select initiative_id from posts where id = $1)
              and audience = (select audience from posts where id = $1)
         )
         and not (post_id = $1 and scope = 'global' and owner_role = 'organizer')`,
      [params.postId],
    );
  }
  const postAt = await client.query<{ created_at: Date; audience: PostAudience }>('select created_at, audience from posts where id = $1', [params.postId]);
  return {
    postId: params.postId,
    name: params.name,
    scope,
    mine: true,
    highPriority: high,
    createdAt: createdAt ?? new Date(),
    postCreatedAt: postAt.rows[0]?.created_at ?? new Date(),
    ...(sealed ? { nameSealed: true as const } : {}),
    audience: postAt.rows[0]?.audience ?? 'all',
  };
}

// Removes the caller's own private bookmark on a post, or the group's shared one.
export async function removeBookmark(
  client: Queryable,
  params: { postId: string; viewer: BookmarkViewer; scope: BookmarkScope },
): Promise<boolean> {
  const match = ownerMatch(params.viewer, params.scope);
  const res = await client.query(
    `delete from post_bookmarks where post_id = $1 and ${match.sql}`,
    [params.postId, match.params[0]],
  );
  return (res.rowCount ?? 0) > 0;
}

// The bookmarks a viewer sees: their own private ones and the group's shared ones, never another member's
// private ones, in one channel, or in every channel they read for the Data tab. A channel the viewer may
// not read gives the feed's. Bookmarks on withheld posts are left out, except for the Data tab.
export async function bookmarksForViewer(
  client: Queryable,
  initiativeId: string,
  viewer: BookmarkViewer,
  km: Pick<NotificationWorkerKeyManager, 'unwrapDek'>,
  audience: PostAudience | 'any',
  page?: { limit: number; offset: number },
): Promise<Bookmark[]> {
  const withheldFilter = audience === 'any' ? '' : 'and p.withheld_at is null';
  const ownPrivate =
    viewer.role === 'participant'
      ? `(pb.scope = 'private' and pb.owner_role = 'participant' and pb.owner_participant_id = $2)`
      : `(pb.scope = 'private' and pb.owner_role = 'organizer')`;
  const canReadRoom = viewer.isLead ?? viewer.role === 'organizer';
  const canReadVerifiedChat = viewer.canReadVerified === true || canReadRoom;
  const anyReadable = readableChannels(viewer);
  const oneChannel =
    audience === 'leads' && canReadRoom ? 'leads' : audience === 'verified' && canReadVerifiedChat ? 'verified' : 'all';
  const channelFilter =
    audience === 'any'
      ? `and p.audience in (${anyReadable.map((a) => `'${a}'`).join(', ')})`
      : `and p.audience = '${oneChannel}'`;
  const { rows } = await client.query<{
    post_id: string;
    scope: BookmarkScope;
    owner_role: string;
    name_enc: Buffer;
    name_sealed: boolean;
    high_priority: boolean;
    created_at: Date;
    post_created_at: Date;
    audience: PostAudience;
    content_dek_ref: string;
  }>(
    `select pb.post_id, pb.scope, pb.owner_role, pb.name_enc, pb.name_sealed, pb.high_priority, pb.created_at,
            p.created_at as post_created_at, p.audience, i.content_dek_ref
     from post_bookmarks pb
     join posts p on p.id = pb.post_id
     join initiatives i on i.id = p.initiative_id
     where p.initiative_id = $1 ${channelFilter} ${withheldFilter} and (pb.scope = 'global' or ${ownPrivate})
     order by pb.created_at, pb.post_id
     ${page ? (viewer.role === 'participant' ? 'limit $3 offset $4' : 'limit $2 offset $3') : ''}`,
    [
      ...(viewer.role === 'participant' ? [initiativeId, viewer.subjectId] : [initiativeId]),
      ...(page ? [page.limit, page.offset] : []),
    ],
  );
  return Promise.all(
    rows.map(async (r) => ({
      postId: r.post_id,
      name: await km.unwrapDek(r.content_dek_ref, r.name_enc).catch(() => '[bookmark unavailable]'),
      scope: r.scope,
      mine: r.scope === 'global' ? (viewer.isLead ?? viewer.role === 'organizer') : true,
      highPriority: r.high_priority,
      createdAt: r.created_at,
      postCreatedAt: r.post_created_at,
      ...(r.name_sealed ? { nameSealed: true as const } : {}),
      audience: r.audience,
    })),
  );
}
