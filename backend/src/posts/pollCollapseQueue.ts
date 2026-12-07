import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';

export const POLL_COLLAPSE_QUEUE_NAME = 'poll-collapse';

export interface PollCollapseJobData {
  postId: string;
}

export function createPollCollapseQueue(connection: Redis, prefix: string): Queue<PollCollapseJobData> {
  return new Queue<PollCollapseJobData>(POLL_COLLAPSE_QUEUE_NAME, {
    connection,
    prefix,
    defaultJobOptions: {
      attempts: 6,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: 1000,
      removeOnFail: false,
    },
  });
}

export async function enqueuePollCollapse(queue: Queue<PollCollapseJobData>, postId: string, delayMs: number): Promise<void> {
  await queue.add('collapse', { postId }, { delay: Math.max(0, delayMs), jobId: `collapse-${postId}` });
}
