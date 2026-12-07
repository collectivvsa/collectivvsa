import type { PostAudience } from '../posts/repository.js';
import type { Redis } from 'ioredis';
import { DISCONNECT_SUBJECT_CHANNEL, initiativeChannel, type RealtimeAudience, type RealtimeEnvelope, type RealtimeEvent } from './pubsub.js';

export type { RealtimeAudience, RealtimeEvent } from './pubsub.js';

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

export async function publishDisconnectSubject(redis: Redis, subjectId: string): Promise<void> {
  await redis.publish(DISCONNECT_SUBJECT_CHANNEL, JSON.stringify({ subjectId }));
}
