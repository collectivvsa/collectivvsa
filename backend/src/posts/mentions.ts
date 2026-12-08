// Works out which members a post mentions with @. Only the organizer, accepted co-organizers and members
// who have a visible post in that same channel can be mentioned, whoever is writing.
import type { Pool, PoolClient } from 'pg';
import { computeUsernameDigest, computeUsernameHashDigest, USERNAME_HASH_PATTERN, type UsernameIndexer } from '../participants/username.js';
import type { PostAudience } from './repository.js';
import { hasVisiblePost } from './visibility.js';

type Queryable = Pool | PoolClient;

const MENTION_RE = /(?:^|[^\w@.-])@([a-zA-Z0-9_.-]{3,32})(?![\w.-])/g;

// The server cannot read a sealed message, so its app sends each name it mentions as the name's hash,
// never the name, at most 1,000 of them.
export const SENT_MENTION_PATTERN = USERNAME_HASH_PATTERN;
export const MAX_SENT_MENTIONS = 1000;

export function sentMentionHandles(hashes: readonly string[] | undefined): string[] {
  return [...new Set(hashes ?? [])];
}

export function extractMentionHandles(...texts: Array<string | null | undefined>): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.matchAll(MENTION_RE)) {
      const handle = m[1];
      if (handle) found.add(handle.toLowerCase());
    }
  }
  return [...found];
}

// Finds members by the keyed lookup value of a name, never by decrypting names. A name that matches no one
// who may be mentioned gives no result, and the writer is left out.
export async function resolveMentions(
  client: Queryable,
  km: UsernameIndexer,
  params: {
    initiativeId: string;
    contentDekRef: string;
    audience: PostAudience;
    handles: string[];
    sentAsHashes?: boolean;
    authorParticipantId: string | null;
    authorIsOrganizer?: boolean;
  },
): Promise<string[]> {
  if (params.handles.length === 0) return [];
  const digests = await Promise.all(
    params.handles.map((h) => (params.sentAsHashes ? computeUsernameHashDigest(km, params.contentDekRef, h) : computeUsernameDigest(km, params.contentDekRef, h))),
  );
  const column = params.sentAsHashes ? 'username_hash_digest' : 'username_digest';
  const { rows } = await client.query<{ id: string }>(
    `select p.id
       from participants p
      where p.initiative_id = $1
        and p.${column} = any($2::text[])
        and ($4::uuid is null or p.id <> $4)
        and not ($5::boolean and p.is_organizer)
        and (
          p.is_organizer
          or p.co_organizer_state = 'accepted'
          -- A WITHHELD post does not make its author mentionable: see hasVisiblePost.
          or ${hasVisiblePost('p', '$3')}
        )`,
    [params.initiativeId, digests, params.audience, params.authorParticipantId, params.authorIsOrganizer ?? false],
  );
  return rows.map((r) => r.id);
}

// A mention row holds only the post and the member it names. After an edit a post's mentions are worked
// out again, so a name taken out removes its row.
export async function insertMentions(client: Queryable, postId: string, participantIds: string[]): Promise<void> {
  if (participantIds.length === 0) return;
  await client.query(
    `insert into post_mentions (post_id, participant_id)
     select $1, unnest($2::uuid[])
     on conflict do nothing`,
    [postId, participantIds],
  );
}

export async function replaceMentions(client: Queryable, postId: string, participantIds: string[]): Promise<void> {
  await client.query('delete from post_mentions where post_id = $1', [postId]);
  await insertMentions(client, postId, participantIds);
}
