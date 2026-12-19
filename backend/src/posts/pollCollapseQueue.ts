// The queue that runs each poll's closing step at its close time. A job holds only the poll's post ID, is
// tried up to six times, and a job that keeps failing stays in the queue where it can be seen.
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { logConnectionErrors } from '../lib/connectionErrors.js';

export const POLL_COLLAPSE_QUEUE_NAME = 'poll-collapse';

export interface PollCollapseJobData {
  postId: string;
}

export function createPollCollapseQueue(connection: Redis, prefix: string): Queue<PollCollapseJobData> {
  return logConnectionErrors(new Queue<PollCollapseJobData>(POLL_COLLAPSE_QUEUE_NAME, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: 6,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: false,
    },
  }), 'poll-collapse queue');
}

export async function enqueuePollCollapse(queue: Queue<PollCollapseJobData>, postId: string, delayMs: number): Promise<void> {
  await queue.add('collapse', { postId }, { delay: Math.max(0, delayMs), jobId: `collapse-${postId}` });
}
