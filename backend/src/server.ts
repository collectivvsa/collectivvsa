// Starts the web server, with its own settings only, and the two ways each closed poll is collapsed, which
// run in this process because only its key manager may re-encrypt content.
import { Worker } from 'bullmq';
import { failToBoot } from './lib/bootFailure.js';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { initErrorReporter, reportError, flushErrorReporter } from './lib/errorReporter.js';
import { describeJobFailure } from './lib/jobFailure.js';
import { createBullMqRedisClient } from './lib/redis.js';
import { collapseAllClosedPolls } from './posts/repository.js';
import { POLL_COLLAPSE_QUEUE_NAME, type PollCollapseJobData } from './posts/pollCollapseQueue.js';
import { processPollCollapseJob } from './posts/pollCollapseWorker.js';

const SHUTDOWN_TIMEOUT_MS = 15_000;

async function main(): Promise<void> {
  const config = loadConfig('api');
  await initErrorReporter(config, 'api');
  const app = await buildApp(config);

  const crash = (err: unknown, kind: string) => {
    app.log.fatal({ err }, `${kind} — exiting`);
    reportError(err);
    void flushErrorReporter().finally(() => process.exit(1));
  };
  process.on('uncaughtException', (err) => crash(err, 'uncaughtException'));
  process.on('unhandledRejection', (reason) => crash(reason, 'unhandledRejection'));

  // On start and then every 15 minutes by default, collapses each closed poll into its totals and deletes
  // its per-voter answers, except while the group is frozen or under a legal hold.
  const runPollSweep = (): void => {
    void collapseAllClosedPolls(app.db, app.keyManager)
      .then((n) => {
        if (n > 0) app.log.info({ count: n }, 'collapsed closed polls (scheduled sweep)');
      })
      .catch((err) => app.log.warn({ err }, 'scheduled poll-collapse sweep failed'));
  };
  const pollSweepTimer = setInterval(runPollSweep, config.pollCollapseSweepIntervalMs);
  pollSweepTimer.unref();
  runPollSweep();

  const pollCollapseConnection = createBullMqRedisClient(config.redisUrl);
  // Runs each poll's collapse job at its closing time, with retries.
  const pollCollapseWorker = new Worker<PollCollapseJobData>(
    POLL_COLLAPSE_QUEUE_NAME,
    (job, token) => processPollCollapseJob(app.db, app.keyManager, job, token),
    { connection: pollCollapseConnection, prefix: config.queuePrefix },
  );
  // A failed job is logged without its ID, which names a post.
  pollCollapseWorker.on('failed', (job, err) => {
    const { tags } = describeJobFailure(POLL_COLLAPSE_QUEUE_NAME, job);
    app.log.error({ attempts: tags.attempts, final: tags.final, err }, 'poll-collapse job failed');
    reportError(err, tags);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    const timer = setTimeout(() => {
      app.log.error('shutdown timed out — forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    try {
      clearInterval(pollSweepTimer);
      await pollCollapseWorker.close();
      pollCollapseConnection.disconnect();
      await app.close();
      clearTimeout(timer);
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => void shutdown(signal));
  }

  app.log.info({ queuePrefix: config.queuePrefix }, 'queue namespace');

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main().catch((err: unknown) => failToBoot(null, err));
