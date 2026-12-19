// The queue of close jobs. A close job is tried up to six times, and one that still fails is kept for
// inspection rather than dropped.
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { logConnectionErrors } from '../lib/connectionErrors.js';

export const CLOSE_INITIATIVE_QUEUE_NAME = 'close-initiative';

export const INACTIVITY_SWEEP_QUEUE_NAME = 'inactivity-sweep';

export interface CloseInitiativeJobData {
  initiativeId: string;
  reason?: 'completed_strike' | 'cancelled' | 'inactivity';
  inactivityWindowDays?: number;
}

export function createCloseInitiativeQueue(connection: Redis, prefix: string): Queue<CloseInitiativeJobData> {
  return logConnectionErrors(new Queue<CloseInitiativeJobData>(CLOSE_INITIATIVE_QUEUE_NAME, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: 6,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 500,
      removeOnFail: false,
    },
  }), 'close queue');
}

// Close jobs carry no fixed job ID, so a later group reusing an ID is never matched to an earlier,
// finished close.
export async function enqueueCloseInitiative(
  queue: Queue<CloseInitiativeJobData>,
  data: CloseInitiativeJobData,
  delayMs = 0,
): Promise<void> {
  await queue.add('close', data, delayMs > 0 ? { delay: delayMs } : undefined);
}
