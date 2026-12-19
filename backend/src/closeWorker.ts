// The closing process, the only process allowed to destroy a group's keys. It closes groups and runs the
// periodic sweeps, and its log lines name job IDs and counts rather than groups.
import { Queue, Worker } from 'bullmq';
import { failToBoot } from './lib/bootFailure.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { createBullMqRedisClient, createRedisClient } from './lib/redis.js';
import { logConnectionErrors } from './lib/connectionErrors.js';
import { closeQueueGracefully } from './lib/queueShutdown.js';
import { SHUTDOWN_TIMEOUT_MS } from './lib/shutdownTimeout.js';
import { processCloseJob } from './deletion/closeJob.js';
import { createWorkerLogger } from './lib/logger.js';
import { initErrorReporter, reportError, flushErrorReporter } from './lib/errorReporter.js';
import { handleJobFailure } from './lib/jobFailure.js';
import { createKeyManager } from './secrets/keyManagerFactory.js';
import {
  CLOSE_INITIATIVE_QUEUE_NAME,
  INACTIVITY_SWEEP_QUEUE_NAME,
  createCloseInitiativeQueue,
} from './deletion/queue.js';
import { NOTIFICATION_QUEUE_NAME, type NotificationDigestJobData } from './notifications/queue.js';
import { sweepDeadRefreshTokens } from './auth/session.js';
import { purgeExpiredWithheldPosts } from './posts/repository.js';
import { sweepDeadHandoverOffers } from './auth/organizerHandover.js';
import { sweepLapsedReturnRequests } from './auth/organizerReturn.js';
import { sweepInactiveInitiatives, reconcileStrandedCloses, resumeClosingInitiatives, STRANDED_CLOSE_MARGIN_MS } from './deletion/sweep.js';
import { reconcileUnclaimedDeks, UNCLAIMED_DEK_GRACE_MS } from './secrets/unclaimedDeks.js';
import { sweepReminders } from './deletion/reminderSweep.js';
import { sweepExpiredVouchRecords } from './vouch/sweep.js';
import { sweepExpiredNoShortcutsRecords } from './noShortcuts/sweep.js';
import { countOverdueLegalHolds } from './compliance/legalHold.js';
import { ADS_EVENTS_RETENTION_DAYS, purgeExpiredAdsEvents } from './ads/repository.js';
import { resolveWorkerHealthPort, startWorkerHealthServer } from './lib/workerHealthServer.js';

const HEALTH_PORT = resolveWorkerHealthPort(process.env, {
  overrideVar: 'CLOSE_WORKER_HEALTH_PORT',
  fallback: 3002,
});
const log = createWorkerLogger('close-worker');

async function main(): Promise<void> {
  const config = loadConfig('close');
  await initErrorReporter(config, 'close-worker');
  const db = createPool(config.databaseUrl);
  const redis = createRedisClient(config.redisUrl, 'close worker redis');
  const bullConnection = createBullMqRedisClient(config.redisUrl);

  const keyManager = await createKeyManager(db, config, 'close');
  const notificationQueue = logConnectionErrors(
    new Queue<NotificationDigestJobData>(NOTIFICATION_QUEUE_NAME, {
      connection: bullConnection,
      prefix: config.queuePrefix,
    }),
    'close worker notification queue',
    log,
  );

  // Each close job waits briefly if the group's closure notice is still going out, then closes the group.
  const worker = logConnectionErrors(new Worker(
    CLOSE_INITIATIVE_QUEUE_NAME,
    async (job, token) => {
      log.info({ jobId: job.id, reason: job.data.reason ?? 'closed' }, 'closing initiative');
      await processCloseJob({ db, keyManager, notificationQueue, redis }, job, token, {
        onDefer: (why) =>
          log.info(
            { jobId: job.id, why },
            why === 'announced'
              ? 'deferring automatic close: the closure notice was just enqueued'
              : 'deferring close: the closure notice has not gone out yet',
          ),
      });
    },
    { connection: bullConnection, prefix: config.queuePrefix },
  ), 'close worker', log);

  // A failed close job is logged and reported on every attempt, with only the queue name, the attempt
  // count and whether retries are used up.
  worker.on('failed', (job, err) => {
    handleJobFailure(log, CLOSE_INITIATIVE_QUEUE_NAME, job, err, 'close job failed');
  });

  // Every sweep interval, and once at start: inactive groups are queued for closing, then the other
  // clean-ups below run in turn.
  const closeQueue = createCloseInitiativeQueue(bullConnection, config.queuePrefix);
  const sweepQueue = logConnectionErrors(
    new Queue(INACTIVITY_SWEEP_QUEUE_NAME, { connection: bullConnection, prefix: config.queuePrefix }),
    'close worker sweep queue',
    log,
  );
  await sweepQueue.add('sweep', {}, { repeat: { every: config.inactivitySweepIntervalMs }, jobId: 'inactivity-sweep' });
  await sweepQueue.add('sweep', {});
  const sweepWorker = logConnectionErrors(new Worker(
    INACTIVITY_SWEEP_QUEUE_NAME,
    async () => {
      const count = await sweepInactiveInitiatives(db, closeQueue, config.inactivityAutoDeleteDays);
      if (count > 0) {
        log.info({ count }, 'swept inactive initiatives for deletion');
      }
      // Deletes sign-in sessions that can never be used again.
      const deadSessions = await sweepDeadRefreshTokens(db);
      if (deadSessions > 0) {
        log.info({ count: deadSessions }, 'deleted refresh tokens that can no longer be redeemed');
      }
      const stranded = await reconcileStrandedCloses(db, closeQueue, config.closeGracePeriodMs + STRANDED_CLOSE_MARGIN_MS);
      if (stranded > 0) {
        log.warn({ count: stranded }, 're-enqueued stranded close request(s) — a prior close enqueue had failed');
      }
      const resumed = await resumeClosingInitiatives(db, closeQueue);
      if (resumed > 0) {
        log.warn({ count: resumed }, 're-enqueued initiative(s) stuck mid-close — the crypto-shred deletion promise is still owed');
      }
      // Destroys keys left behind by a group creation that never completed.
      const strayDeks = await reconcileUnclaimedDeks(db, keyManager, UNCLAIMED_DEK_GRACE_MS);
      if (strayDeks.destroyed > 0) {
        log.warn({ count: strayDeks.destroyed }, 'destroyed DEK(s) from initiative creations that never committed');
      }
      if (strayDeks.failed > 0) {
        log.warn({ count: strayDeks.failed }, 'stray DEK(s) could not be destroyed — still claimed, will retry');
      }
      const reminders = await sweepReminders(db, redis, notificationQueue, config.inactivityAutoDeleteDays);
      if (reminders > 0) {
        log.info({ count: reminders }, 'enqueued reminders');
      }
      // Logs only the number of legal holds past their review date. Nothing here releases a hold.
      const overdueHolds = await countOverdueLegalHolds(db);
      if (overdueHolds > 0) {
        log.warn({ count: overdueHolds }, 'legal holds past their review date — run list-legal-holds');
      }
      const purgedAdsEvents = await purgeExpiredAdsEvents(db, ADS_EVENTS_RETENTION_DAYS);
      if (purgedAdsEvents > 0) {
        log.info({ count: purgedAdsEvents }, 'purged expired ad funnel counters');
      }
      // Deletes posts withheld after a copyright notice once their withholding period is over, except in
      // a held group or where a counter-notice is on file.
      const purgedWithheld = await purgeExpiredWithheldPosts(db);
      if (purgedWithheld > 0) {
        log.info({ count: purgedWithheld }, 'destroyed withheld posts past their retention window');
      }
      // Clears the password hashes and link secrets that lapsed organizer handover offers and return
      // requests held.
      const settledOffers = await sweepDeadHandoverOffers(db);
      if (settledOffers > 0) {
        log.info({ count: settledOffers }, 'settled lapsed organizer handover offers and cleared their secrets');
      }
      const settledReturns = await sweepLapsedReturnRequests(db);
      if (settledReturns > 0) {
        log.info({ count: settledReturns }, 'settled lapsed organizer return requests and cleared their secrets');
      }
      // Deletes vouch records, weekly organizing totals and nominations once past their time limits, in
      // groups that are not held or frozen.
      const vouch = await sweepExpiredVouchRecords(db);
      if (vouch.keys + vouch.spentVouches + vouch.spentPasses + vouch.weeklyCounts > 0) {
        log.info(vouch, 'purged expired vouch records');
      }
      const noShortcuts = await sweepExpiredNoShortcutsRecords(db);
      if (noShortcuts.conversationWeeks + noShortcuts.nominations > 0) {
        log.info(noShortcuts, 'purged expired organizing records');
      }
    },
    { connection: bullConnection, prefix: config.queuePrefix },
  ), 'close worker sweep', log);
  sweepWorker.on('failed', (job, err) => {
    handleJobFailure(log, INACTIVITY_SWEEP_QUEUE_NAME, job, err, 'sweep job failed');
  });

  const health = await startWorkerHealthServer(
    { query: (sql) => db.query(sql), ping: () => redis.ping(), logger: log },
    HEALTH_PORT,
  );

  log.info({ queuePrefix: config.queuePrefix }, 'queue namespace');
  log.info('listening');

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'shutting down');
    const timer = setTimeout(() => {
      log.error('shutdown timed out — forcing exit');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();
    try {
      await health.close();
      await worker.close();
      await sweepWorker.close();
      await closeQueueGracefully(sweepQueue);
      await closeQueueGracefully(closeQueue);
      await closeQueueGracefully(notificationQueue);
      await db.end();
      redis.disconnect();
      bullConnection.disconnect();
      clearTimeout(timer);
      process.exit(0);
    } catch (err) {
      log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => void shutdown(signal));
  }
}

const crash = (err: unknown, kind: string) => {
  log.fatal({ err }, `${kind} — exiting`);
  reportError(err);
  void flushErrorReporter().finally(() => process.exit(1));
};
process.on('uncaughtException', (err) => crash(err, 'uncaughtException'));
process.on('unhandledRejection', (reason) => crash(reason, 'unhandledRejection'));

main().catch((err: unknown) => failToBoot(log, err));
