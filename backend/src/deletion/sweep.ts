// The closing process's periodic sweeps: queue groups past their inactivity deadline, re-queue close
// requests whose job was lost, and resume closes that stopped part way.
import type { Pool } from 'pg';
import type { Queue } from 'bullmq';
import { findInactiveInitiativeIds } from '../initiatives/repository.js';
import { enqueueCloseInitiative, type CloseInitiativeJobData } from './queue.js';

// Each selected group is checked again when its close job runs, so a group that became active in between
// is kept.
export async function sweepInactiveInitiatives(
  db: Pool,
  closeQueue: Queue<CloseInitiativeJobData>,
  days: number,
): Promise<number> {
  const ids = await findInactiveInitiativeIds(db, days);
  for (const id of ids) {
    await enqueueCloseInitiative(closeQueue, { initiativeId: id, reason: 'inactivity', inactivityWindowDays: days });
  }
  return ids.length;
}

export const STRANDED_CLOSE_MARGIN_MS = 45 * 60 * 1000;

// Re-queues an organizer's close request still waiting 45 minutes past its grace period with no close
// under way, unless the group is held or frozen.
export async function reconcileStrandedCloses(
  db: Pool,
  closeQueue: Queue<CloseInitiativeJobData>,
  olderThanMs: number,
): Promise<number> {
  const { rows } = await db.query<{ id: string }>(
    `select id from initiatives
     where close_requested_at is not null
       and close_requested_at < now() - make_interval(secs => $1)
       and not frozen and not legal_hold
       and status <> 'closing'`,
    [Math.max(0, olderThanMs) / 1000],
  );
  for (const { id } of rows) {
    await enqueueCloseInitiative(closeQueue, { initiativeId: id }, 0);
  }
  return rows.length;
}

// Re-queues every group already marked as closing, until its row is gone. A hold cannot stop a close at
// that point.
export async function resumeClosingInitiatives(
  db: Pool,
  closeQueue: Queue<CloseInitiativeJobData>,
): Promise<number> {
  const { rows } = await db.query<{ id: string }>("select id from initiatives where status = 'closing'");
  for (const { id } of rows) {
    await enqueueCloseInitiative(closeQueue, { initiativeId: id }, 0);
  }
  return rows.length;
}
