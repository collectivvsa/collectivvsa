// Queues the scheduled reminders: a strike or meeting starting within a day, the check-in nudge, and the
// warning that a group will close for inactivity. Each fires once per date, marked by a Redis key that
// names the group, lasts 15 days and is deleted when the group closes.
import type { Pool } from 'pg';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';
import {
  findInitiativesNearingInactivityDeletion,
  findMeetingsNeedingReminder,
  findStrikesNeedingCheckinReminder,
  findStrikesNeedingReminder,
} from '../initiatives/repository.js';
import {
  enqueueNotificationDigest,
  type InitiativeDigestKind,
  type NotificationDigestJobData,
} from '../notifications/queue.js';

const REMINDER_WINDOW_HOURS = 24;
import { INACTIVITY_WARN_GRACE_DAYS } from './inactivityClock.js';
const DEDUP_TTL_SECONDS = 15 * 24 * 60 * 60;

async function claim(redis: Redis, key: string): Promise<boolean> {
  const result = await redis.set(key, '1', 'EX', DEDUP_TTL_SECONDS, 'NX');
  return result === 'OK';
}

export async function sweepReminders(
  db: Pool,
  redis: Redis,
  notificationQueue: Queue<NotificationDigestJobData>,
  inactivityAutoDeleteDays: number,
): Promise<number> {
  let enqueued = 0;

  const enqueueOnce = async (key: string, initiativeId: string, kind: InitiativeDigestKind) => {
    if (await claim(redis, key)) {
      try {
        await enqueueNotificationDigest(notificationQueue, { initiativeId, kind });
        enqueued += 1;
      } catch (err) {
        await redis.del(key).catch(() => undefined);
        throw err;
      }
    }
  };

  for (const s of await findStrikesNeedingReminder(db, REMINDER_WINDOW_HOURS)) {
    await enqueueOnce(`reminder:strike:${s.id}:${s.strikeDate.toISOString()}`, s.id, 'strike_reminder');
  }
  for (const m of await findMeetingsNeedingReminder(db, REMINDER_WINDOW_HOURS)) {
    await enqueueOnce(`reminder:meeting:${m.id}:${m.meetingDate.toISOString()}`, m.id, 'meeting_reminder');
  }
  for (const c of await findStrikesNeedingCheckinReminder(db, REMINDER_WINDOW_HOURS)) {
    await enqueueOnce(`reminder:checkin:${c.id}:${c.strikeDate.toISOString()}`, c.id, 'checkin_reminder');
  }

  if (inactivityAutoDeleteDays > INACTIVITY_WARN_GRACE_DAYS) {
    for (const n of await findInitiativesNearingInactivityDeletion(
      db,
      inactivityAutoDeleteDays,
      INACTIVITY_WARN_GRACE_DAYS,
    )) {
      await enqueueOnce(`reminder:inactivity:${n.id}:${n.effectiveClock.toISOString()}`, n.id, 'inactivity_warning');
    }
  }

  return enqueued;
}
