// Logs and reports a failed background job. The report's tags are only the queue name, the attempt count
// and whether retries are used up, never a group or post ID.
import { reportError, type ErrorTags } from './errorReporter.js';

export interface FailedJobFacts {
  id?: string;
  attemptsMade?: number;
  opts?: { attempts?: number };
}

export interface JobFailureLogger {
  error: (obj: Record<string, unknown>, msg: string) => void;
}

export interface JobFailure {
  attempts: number;
  final: boolean | 'unknown';
  tags: ErrorTags;
}

export function describeJobFailure(queue: string, job: FailedJobFacts | undefined): JobFailure {
  const attempts = job?.attemptsMade ?? 0;
  const allowed = job?.opts?.attempts ?? 1;
  const final = job === undefined ? 'unknown' : attempts >= allowed;
  return { attempts, final, tags: { queue, attempts, final } };
}

export const jobFailureTagKeys = ['queue', 'attempts', 'final'] as const;

export function handleJobFailure(
  log: JobFailureLogger,
  queue: string,
  job: FailedJobFacts | undefined,
  err: unknown,
  message: string,
): JobFailure {
  const failure = describeJobFailure(queue, job);
  log.error({ jobId: job?.id, attempts: failure.attempts, final: failure.final, err }, message);
  reportError(err, failure.tags);
  return failure;
}
