// The operator console's system panel: whether the database and Redis answer, job counts for the
// closing and notification queues, response counts by route, uptime and the build serving. Nothing
// about any group or member.
import type { FastifyInstance } from 'fastify';
import type { Queue } from 'bullmq';
import { CLOSE_INITIATIVE_QUEUE_NAME } from '../deletion/queue.js';
import { NOTIFICATION_QUEUE_NAME } from '../notifications/queue.js';
import type { ErrorCounterEntry } from './errorCounter.js';

const STUCK_OLDEST_WAITING_MS = 10 * 60 * 1000;

export interface QueueHealth {
  name: string;
  reachable: boolean;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  oldestWaitingAgeMs: number | null;
  stuck: boolean;
}

export interface SystemHealth {
  db: 'ok' | 'down';
  redis: 'ok' | 'down';
  queues: QueueHealth[];
  errorRates: ErrorCounterEntry[];
  uptimeSeconds: number;
  version: string;
  generatedAt: string;
}

async function queueHealth(name: string, queue: Queue): Promise<QueueHealth> {
  try {
    const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
    const [oldest] = await queue.getWaiting(0, 0);
    const oldestWaitingAgeMs = oldest ? Date.now() - oldest.timestamp : null;
    const waiting = counts.waiting ?? 0;
    const failed = counts.failed ?? 0;
    const stuck =
      failed > 0 || (waiting > 0 && oldestWaitingAgeMs !== null && oldestWaitingAgeMs > STUCK_OLDEST_WAITING_MS);
    return {
      name,
      reachable: true,
      waiting,
      active: counts.active ?? 0,
      delayed: counts.delayed ?? 0,
      failed,
      completed: counts.completed ?? 0,
      oldestWaitingAgeMs,
      stuck,
    };
  } catch {
    return {
      name,
      reachable: false,
      waiting: 0,
      active: 0,
      delayed: 0,
      failed: 0,
      completed: 0,
      oldestWaitingAgeMs: null,
      stuck: false,
    };
  }
}

export async function getSystemHealth(app: FastifyInstance): Promise<SystemHealth> {
  const [db, redis] = await Promise.all([
    app.db
      .query('select 1')
      .then(() => 'ok' as const)
      .catch(() => 'down' as const),
    app.redis
      .ping()
      .then(() => 'ok' as const)
      .catch(() => 'down' as const),
  ]);

  const queues = await Promise.all([
    queueHealth(CLOSE_INITIATIVE_QUEUE_NAME, app.closeInitiativeQueue),
    queueHealth(NOTIFICATION_QUEUE_NAME, app.notificationQueue),
  ]);

  return {
    db,
    redis,
    queues,
    errorRates: app.errorCounter.snapshot(),
    uptimeSeconds: Math.round(process.uptime()),
    version:
      process.env.K_REVISION?.trim() ||
      process.env.APP_VERSION?.trim() ||
      process.env.npm_package_version?.trim() ||
      'dev',
    generatedAt: new Date().toISOString(),
  };
}
