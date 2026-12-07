import { DelayedError } from 'bullmq';
import type { Pool } from 'pg';
import { collapsePollIfDue } from './repository.js';
import type { PostKeyManager } from './repository.js';
import type { PollCollapseJobData } from './pollCollapseQueue.js';

export interface ReschedulableJob {
  data: PollCollapseJobData;
  moveToDelayed(timestamp: number, token?: string): Promise<void>;
}

export async function processPollCollapseJob(
  db: Pool,
  keyManager: PostKeyManager,
  job: ReschedulableJob,
  token: string | undefined,
  now: () => number = Date.now,
): Promise<void> {
  const result = await collapsePollIfDue(db, job.data.postId, keyManager);
  if (typeof result === 'object') {
    await job.moveToDelayed(now() + result.retryInMs, token);
    throw new DelayedError();
  }
}
