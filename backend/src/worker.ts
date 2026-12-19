// The notification sender: a separate process that sends notification digests, under its own database
// role, with a key manager that may only decrypt, and without the token-signing secret or the identity
// master secret.
import { Worker } from 'bullmq';
import { failToBoot } from './lib/bootFailure.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { createBullMqRedisClient } from './lib/redis.js';
import { logConnectionErrors } from './lib/connectionErrors.js';
import { SHUTDOWN_TIMEOUT_MS } from './lib/shutdownTimeout.js';
import { createWorkerLogger } from './lib/logger.js';
import { initErrorReporter, reportError, flushErrorReporter } from './lib/errorReporter.js';
import { handleJobFailure } from './lib/jobFailure.js';
import { createKeyManager } from './secrets/keyManagerFactory.js';
import { createEmailSender } from './notifications/emailSenderFactory.js';
import { createSmsSender } from './notifications/smsSender.js';
import { createPushSender } from './notifications/pushSender.js';
import { NOTIFICATION_QUEUE_NAME, createNotificationQueue, scheduleOperatorSummarySweep } from './notifications/queue.js';
import { processNotificationDigest } from './notifications/processDigest.js';
import { resolveWorkerHealthPort, startWorkerHealthServer } from './lib/workerHealthServer.js';

const HEALTH_PORT = resolveWorkerHealthPort(process.env, {
  overrideVar: 'NOTIFY_WORKER_HEALTH_PORT',
  fallback: 3001,
});
const log = createWorkerLogger('notification-worker');

async function main(): Promise<void> {
  const config = loadConfig('notification');
  await initErrorReporter(config, 'notification-worker');
  const db = createPool(config.databaseUrl);
  const connection = createBullMqRedisClient(config.redisUrl);

  const keyManager = await createKeyManager(db, config, 'notification');
  const emailSender = await createEmailSender(config, config.digestEmailProvider);
  const smsSender = createSmsSender(config);
  const pushSender = createPushSender(config);

  // Takes jobs only from this deployment's queue namespace.
  const worker = logConnectionErrors(new Worker(
    NOTIFICATION_QUEUE_NAME,
    async (job) => {
      await processNotificationDigest(
        {
          db, keyManager, emailSender, smsSender, pushSender, logger: log, frontendOrigin: config.frontendOrigin,
          operatorConsoleOrigin: config.operatorConsoleOrigin,
          claimOnce: async (key, ttlSeconds) => (await connection.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK',
        },
        job.data,
      );
    },
    { connection, prefix: config.queuePrefix },
  ), 'notification worker', log);

  const operatorQueue = createNotificationQueue(connection, config.queuePrefix);
  await scheduleOperatorSummarySweep(operatorQueue);

  worker.on('failed', (job, err) => {
    handleJobFailure(log, NOTIFICATION_QUEUE_NAME, job, err, 'notification job failed');
  });

  // Readiness is checked through this process's own database role and Redis connection.
  const health = await startWorkerHealthServer(
    { query: (sql) => db.query(sql), ping: () => connection.ping(), logger: log },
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
      await operatorQueue.close();
      await db.end();
      connection.disconnect();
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
