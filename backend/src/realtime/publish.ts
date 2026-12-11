// Publishes a realtime event to every web server, tagged with the audience allowed to receive it. In a
// group whose counts move in five-minute snapshots, the web server sends no event carrying a count.
import type { PostAudience } from '../posts/repository.js';
import type { Redis } from 'ioredis';
import {
  DISCONNECT_SUBJECT_CHANNEL,
  SUBJECT_EVENT_CHANNEL,
  initiativeChannel,
  type RealtimeAudience,
  type RealtimeEnvelope,
  type RealtimeEvent,
  type SubjectEnvelope,
} from './pubsub.js';

export type { RealtimeAudience, RealtimeEvent } from './pubsub.js';

// The events that carry a count. In the web server they are dropped where a group's counts are
// snapshotted, and when that cannot be checked.
const COUNT_EVENT_TYPES: ReadonlySet<RealtimeEvent['type']> = new Set([
  'poll_tally_updated',
  'checkin_count_updated',
  'strike_commitment_updated',
  'meeting_commitment_updated',
  'pledge_commitment_updated',
]);

let countsSnapshotted: ((initiativeId: string) => Promise<boolean>) | null = null;
export function setCountsSnapshottedResolver(resolver: ((initiativeId: string) => Promise<boolean>) | null): void {
  countsSnapshotted = resolver;
}

// Every event names its audience: the whole group, one sign-in role, the organizers, or the Verified chat.
export async function publishRealtimeEvent(
  redis: Redis,
  initiativeId: string,
  event: RealtimeEvent,
  audience: RealtimeAudience,
): Promise<void> {
  if (COUNT_EVENT_TYPES.has(event.type) && countsSnapshotted) {
    let suppress = true;
    try {
      suppress = await countsSnapshotted(initiativeId);
    } catch {
      suppress = true;
    }
    if (suppress) return;
  }
  const envelope: RealtimeEnvelope = { audience, event };
  await redis.publish(initiativeChannel(initiativeId), JSON.stringify(envelope));
}

// A post's events go to its channel's audience: the whole group for the feed, the organizers for their
// room, and the organizers and verified members for the Verified chat.
export function audienceForPost(postAudience: PostAudience): RealtimeAudience {
  switch (postAudience) {
    case 'all':
      return 'all';
    case 'leads':
      return 'lead';
    case 'verified':
      return 'verified';
  }
}

// A failed publish after a stored change is logged without the group's id and does not fail the request.
export async function publishCommitted(
  redis: Redis,
  log: { warn: (obj: unknown, msg: string) => void },
  initiativeId: string,
  event: RealtimeEvent,
  audience: RealtimeAudience,
  what: string,
): Promise<void> {
  try {
    await publishRealtimeEvent(redis, initiativeId, event, audience);
  } catch (err) {
    log.warn({ err }, `${what} committed but its realtime publish failed`);
  }
}

// The writes that start, answer, cancel or complete a move of the organizer's seat, stop a former
// organizer's return, or let a member leave. After any of them succeeds, the organizing team's open apps
// are told to look again.
export const SEAT_CHANGE_ROUTES: ReadonlySet<string> = new Set([
  'POST /initiatives/:id/organizer-handover',
  'POST /initiatives/:id/organizer-handover/withdraw',
  'POST /initiatives/:id/organizer-handover/decline',
  'POST /initiatives/:id/organizer-handover/accept',
  'POST /initiatives/:id/organizer-reissue',
  'POST /initiatives/:id/organizer-reissue/approve',
  'POST /initiatives/:id/organizer-reissue/cancel',
  'POST /initiatives/:id/organizer-reissue/claim',
  'POST /initiatives/:id/organizer-reissue/reclaim',
  'POST /initiatives/:id/organizer-returns/:returnId/stop',
  'DELETE /participants/me',
]);

// Asks every web server to close one account's live sockets, for example when a member leaves.
export async function publishDisconnectSubject(redis: Redis, subjectId: string): Promise<void> {
  await redis.publish(DISCONNECT_SUBJECT_CHANNEL, JSON.stringify({ subjectId }));
}

// Tells one member's open apps that somebody else changed their own record, so they ask for it again. A
// failed send is logged and never fails the change.
export async function publishSelfChanged(
  redis: Redis,
  log: { warn: (obj: unknown, msg: string) => void },
  subjectId: string,
  what: string,
  db?: { query: <R extends Record<string, unknown>>(sql: string, params: unknown[]) => Promise<{ rows: R[] }> },
): Promise<void> {
  try {
    const credentials = db
      ? (await db.query<{ id: string }>('select id from organizer_credentials where participant_id = $1 and revoked_at is null', [subjectId])).rows.map((r) => r.id)
      : [];
    for (const id of [subjectId, ...credentials]) {
      const envelope: SubjectEnvelope = { subjectId: id, event: { type: 'self_changed' } };
      await redis.publish(SUBJECT_EVENT_CHANNEL, JSON.stringify(envelope));
    }
  } catch (err) {
    log.warn({ err }, `${what} committed but telling the member's apps failed`);
  }
}
