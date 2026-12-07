import type { Pool } from 'pg';
import type { Queue } from 'bullmq';
import { findInactiveInitiativeIds } from '../initiatives/repository.js';
import { enqueueCloseInitiative, type CloseInitiativeJobData } from './queue.js';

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
