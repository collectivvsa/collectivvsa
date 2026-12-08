// The note of messages that reference a member in one channel: replies to their posts and mentions of
// them, newer than their last dismissal. Withheld posts and the member's own posts are left out.
import type { Pool, PoolClient } from 'pg';
import type { PostAudience } from './repository.js';

type Queryable = Pool | PoolClient;

export type ReferenceKind = 'reply' | 'mention';

export type ReferenceEntry = {
  postId: string;
  createdAt: string;
  kind: ReferenceKind;
};

export const MAX_REFERENCE_ENTRIES = 50;

export type ReferenceQuery = {
  initiativeId: string;
  participantId: string;
  isMainOrganizer: boolean;
  audience: PostAudience;
  since: Date | null;
};

// At most 50 entries, oldest first, with the full count. Each entry is a post ID, its time and whether it
// is a reply or a mention.
export async function listReferences(
  client: Queryable,
  q: ReferenceQuery,
): Promise<{ entries: ReferenceEntry[]; total: number }> {
  const params = [q.initiativeId, q.participantId, q.audience, q.since, q.isMainOrganizer];
  const arms = `
    select child.id, child.created_at, 'reply' as kind
      from posts child
      join posts parent on parent.id = child.reply_to_post_id
     where child.initiative_id = $1
       and child.audience = $3::text
       and child.withheld_at is null
       and parent.withheld_at is null
       and ($4::timestamptz is null or child.created_at > $4::timestamptz)
       and case when $5::boolean then parent.author_type = 'organizer' and parent.author_participant_id is null else parent.author_participant_id = $2::uuid end
       and case when $5::boolean then not (child.author_type = 'organizer' and child.author_participant_id is null) else child.author_participant_id is distinct from $2::uuid end
    union all
    select p.id, p.created_at, 'mention' as kind
      from posts p
      join post_mentions pm on pm.post_id = p.id
     where p.initiative_id = $1
       and p.audience = $3::text
       and p.withheld_at is null
       and pm.participant_id = $2::uuid
       and ($4::timestamptz is null or p.created_at > $4::timestamptz)
       and case when $5::boolean then not (p.author_type = 'organizer' and p.author_participant_id is null) else p.author_participant_id is distinct from $2::uuid end`;

  const { rows } = await client.query<{ id: string; created_at: Date; kind: ReferenceKind }>(
    `with refs as (${arms}),
     deduped as (
       select distinct on (id) id, created_at, kind from refs order by id, kind
     )
     select id, created_at, kind from deduped order by created_at asc, id asc limit ${MAX_REFERENCE_ENTRIES}`,
    params,
  );

  const countRes = await client.query<{ count: string }>(
    `with refs as (${arms}) select count(distinct id) as count from refs`,
    params,
  );

  return {
    entries: rows.map((r) => ({ postId: r.id, createdAt: r.created_at.toISOString(), kind: r.kind })),
    total: Number(countRes.rows[0]?.count ?? 0),
  };
}

// Each member has one dismissal time per channel, on their own member row. Dismissing sets it to now, and
// it never moves back.
export function referenceMarkColumn(audience: PostAudience): 'refs_feed_at' | 'refs_room_at' | 'refs_verified_at' {
  switch (audience) {
    case 'all':
      return 'refs_feed_at';
    case 'leads':
      return 'refs_room_at';
    case 'verified':
      return 'refs_verified_at';
  }
}

export async function readReferenceMark(
  client: Queryable,
  participantId: string,
  audience: PostAudience,
): Promise<Date | null> {
  const col = referenceMarkColumn(audience);
  const { rows } = await client.query<Record<string, Date | null>>(
    `select ${col} from participants where id = $1`,
    [participantId],
  );
  return rows[0]?.[col] ?? null;
}

export async function dismissReferences(
  client: Queryable,
  participantId: string,
  audience: PostAudience,
): Promise<void> {
  const col = referenceMarkColumn(audience);
  await client.query(
    `update participants set ${col} = greatest(coalesce(${col}, now()), now()) where id = $1`,
    [participantId],
  );
}
