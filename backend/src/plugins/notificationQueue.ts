// The queue of notification digests, under this deployment's prefix. The web server only adds jobs to it.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { createBullMqRedisClient } from '../lib/redis.js';
import { closeQueueGracefully } from '../lib/queueShutdown.js';
import { limitQueueWait } from '../lib/timeLimits.js';
import { createNotificationQueue } from '../notifications/queue.js';

export async function registerNotificationQueue(
  app: FastifyInstance,
  config: Pick<Config, 'redisUrl' | 'queuePrefix'>,
): Promise<void> {
  const connection = createBullMqRedisClient(config.redisUrl);
  const queue = limitQueueWait(createNotificationQueue(connection, config.queuePrefix));

  app.decorate('notificationQueue', queue);
  app.addHook('onClose', async () => {
    await closeQueueGracefully(queue);
    connection.disconnect();
  });
}
