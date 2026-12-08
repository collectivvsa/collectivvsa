// Decides whether destroying a group's keys should wait for its closure notice to go out. The wait is a
// courtesy with a limit: five minutes at most, and only while a notice is still queued or sending.
import type { Pool } from 'pg';
import type { Queue } from 'bullmq';
import type { NotificationDigestJobData } from '../notifications/queue.js';

export const CLOSURE_NOTICE_MAX_WAIT_MS = 5 * 60_000;

async function pendingClosureNoticeSince(
  queue: Queue<NotificationDigestJobData>,
  initiativeId: string,
): Promise<number | null> {
  const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
  let oldest: number | null = null;
  for (const job of jobs) {
    if (!job?.data || job.data.kind !== 'closure' || job.data.initiativeId !== initiativeId) continue;
    const since = job.timestamp;
    if (typeof since !== 'number' || !Number.isFinite(since)) continue;
    oldest = oldest === null ? since : Math.min(oldest, since);
  }
  return oldest;
}

async function closureNoticePending(
  queue: Queue<NotificationDigestJobData>,
  initiativeId: string,
): Promise<boolean> {
  const jobs = await queue.getJobs(['waiting', 'delayed', 'active']);
  return jobs.some((job) => job?.data && job.data.kind === 'closure' && job.data.initiativeId === initiativeId);
}

// For an organizer's close the five minutes run from the request, and for an automatic close from when
// its notice was queued, once the close is committed. A notice that failed part way is not waited for.
export async function shouldWaitForClosureNotice(
  db: Pool,
  queue: Queue<NotificationDigestJobData>,
  initiativeId: string,
  now: () => number = Date.now,
): Promise<boolean> {
  const { rows } = await db.query<{ close_requested_at: Date | null; status: string }>(
    'select close_requested_at, status from initiatives where id = $1',
    [initiativeId],
  );
  const row = rows[0];
  if (!row) return false;
  const requestedAt = row.close_requested_at;
  if (requestedAt) {
    if (now() - requestedAt.getTime() > CLOSURE_NOTICE_MAX_WAIT_MS) return false;
    return closureNoticePending(queue, initiativeId);
  }
  if (row.status !== 'closing') return false;
  const since = await pendingClosureNoticeSince(queue, initiativeId);
  if (since === null) return false;
  return now() - since <= CLOSURE_NOTICE_MAX_WAIT_MS;
}
