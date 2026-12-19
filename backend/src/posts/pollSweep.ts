// When the closed-poll sweep runs: once on start, then once every interval. A run that fails is tried once
// more a minute later, and a retry that fails waits for the next interval.

export interface PollSweepLogger {
  info: (obj: Record<string, unknown>, msg: string) => void;
  warn: (obj: Record<string, unknown>, msg: string) => void;
}

export const POLL_SWEEP_RETRY_DELAY_MS = 60_000;

export interface PollSweepHandle {
  stop: () => void;
}

export function startPollSweep(
  run: () => Promise<number>,
  log: PollSweepLogger,
  intervalMs: number,
  retryDelayMs: number = POLL_SWEEP_RETRY_DELAY_MS,
): PollSweepHandle {
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const runOnce = (isRetry: boolean): void => {
    void run().then(
      (n) => {
        if (n > 0) log.info({ count: n }, 'collapsed closed polls (scheduled sweep)');
      },
      (err: unknown) => {
        if (isRetry) {
          log.warn({ err, wasRetry: true }, 'scheduled poll-collapse sweep failed');
          return;
        }
        if (stopped || retryTimer !== null) {
          log.warn({ err }, 'scheduled poll-collapse sweep failed');
          return;
        }
        log.warn({ err, retryInMs: retryDelayMs }, 'scheduled poll-collapse sweep failed');
        retryTimer = setTimeout(() => {
          retryTimer = null;
          runOnce(true);
        }, retryDelayMs);
        retryTimer.unref();
      },
    );
  };

  const intervalTimer = setInterval(() => runOnce(false), intervalMs);
  intervalTimer.unref();
  runOnce(false);

  return {
    stop: () => {
      stopped = true;
      clearInterval(intervalTimer);
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    },
  };
}
