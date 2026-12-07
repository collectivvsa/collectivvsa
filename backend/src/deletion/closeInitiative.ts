import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';
import type { CloseWorkerKeyManager } from '../secrets/keyManager.js';
import { erasableAtSql, PAST_EVENT_GRACE_DAYS } from './inactivityClock.js';
import {
  drainNotificationJobsForInitiative,
  enqueueNotificationDigest,
  type NotificationDigestJobData,
} from '../notifications/queue.js';

export interface CloseWorkerDeps {
  db: Pool;
  keyManager: CloseWorkerKeyManager;
  notificationQueue: Queue<NotificationDigestJobData>;
  redis: Redis;
}

export type CloseOutcome = 'preserved' | 'announced' | 'closed';

export async function closeInitiative(
  deps: CloseWorkerDeps,
  initiativeId: string,
  opts: { inactivityWindowDays?: number } = {},
): Promise<CloseOutcome> {
  const inactivity = opts.inactivityWindowDays;
  const client = await deps.db.connect();
  let refs: { content_dek_ref: string | null; contact_dek_ref: string | null } | null = null;
  let announce = false;
  try {
    await client.query('begin');
    const { rows: priorRows } = await client.query<{ status: string; close_requested_at: Date | null }>(
      'select status, close_requested_at from initiatives where id = $1 for update',
      [initiativeId],
    );
    const prior = priorRows[0];
    const freshClaim =
      inactivity === undefined
        ? 'not (frozen or legal_hold) and close_requested_at is not null'
        : `not (frozen or legal_hold)
             and now() >= ${erasableAtSql('$2', '$3')}`;
    const params =
      inactivity === undefined ? [initiativeId] : [initiativeId, inactivity, PAST_EVENT_GRACE_DAYS];
    const { rows } = await client.query<{ content_dek_ref: string | null; contact_dek_ref: string | null }>(
      `update initiatives set status = 'closing'
       where id = $1 and (status = 'closing' or (${freshClaim}))
       returning content_dek_ref, contact_dek_ref`,
      params,
    );
    refs = rows[0] ?? null;
    announce =
      refs !== null
      && inactivity !== undefined
      && prior !== undefined
      && prior.status !== 'closing'
      && prior.close_requested_at === null;
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  if (!refs) {
    return 'preserved';
  }
  if (announce) {
    await enqueueNotificationDigest(deps.notificationQueue, { kind: 'closure', initiativeId, reason: 'inactivity' });
    return 'announced';
  }
  if (refs.content_dek_ref) await deps.keyManager.destroyDek(refs.content_dek_ref);
  if (refs.contact_dek_ref) await deps.keyManager.destroyDek(refs.contact_dek_ref);
  await drainNotificationJobsForInitiative(deps.notificationQueue, initiativeId);

  await deps.redis.del(`ratelimit:email-start:initiative:${initiativeId}`);

  await deleteKeysMatching(deps.redis, `reminder:*:${initiativeId}:*`);

  await deps.db.query('delete from initiatives where id = $1', [initiativeId]);
  return 'closed';
}

async function deleteKeysMatching(redis: CloseWorkerDeps['redis'], pattern: string): Promise<void> {
  let cursor = '0';
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
    cursor = next;
    if (keys.length > 0) await redis.del(...keys);
  } while (cursor !== '0');
}
