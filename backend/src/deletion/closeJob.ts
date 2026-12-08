// Runs one close job: while the group's closure notice is still going out it waits, for a bounded time,
// and then it closes the group. Waiting does not use up the job's retries.
import { DelayedError, type Job } from 'bullmq';
import { closeInitiative, type CloseWorkerDeps } from './closeInitiative.js';
import { shouldWaitForClosureNotice } from './closureNoticeGate.js';
import type { CloseInitiativeJobData } from './queue.js';

export const CLOSE_NOTICE_RECHECK_MS = 10_000;

export type CloseDeferral = 'notice_pending' | 'announced';

export interface CloseJobOptions {
  recheckMs?: number;
  now?: () => number;
  onDefer?: (why: CloseDeferral) => void;
}

export async function processCloseJob(
  deps: CloseWorkerDeps,
  job: Job<CloseInitiativeJobData>,
  token: string | undefined,
  opts: CloseJobOptions = {},
): Promise<void> {
  const defer = async (why: CloseDeferral): Promise<never> => {
    opts.onDefer?.(why);
    await job.moveToDelayed(Date.now() + (opts.recheckMs ?? CLOSE_NOTICE_RECHECK_MS), token);
    throw new DelayedError();
  };
  if (await shouldWaitForClosureNotice(deps.db, deps.notificationQueue, job.data.initiativeId, opts.now)) {
    await defer('notice_pending');
  }
  const outcome = await closeInitiative(deps, job.data.initiativeId, {
    inactivityWindowDays: job.data.inactivityWindowDays,
  });
  if (outcome === 'announced') await defer('announced');
}
