// The queue of group closings, under this deployment's prefix. The web server only adds jobs to it.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { createBullMqRedisClient } from '../lib/redis.js';
import { closeQueueGracefully } from '../lib/queueShutdown.js';
import { limitQueueWait } from '../lib/timeLimits.js';
import { createCloseInitiativeQueue } from '../deletion/queue.js';

export async function registerCloseInitiativeQueue(
  app: FastifyInstance,
  config: Pick<Config, 'redisUrl' | 'queuePrefix'>,
): Promise<void> {
  const connection = createBullMqRedisClient(config.redisUrl);
  const queue = limitQueueWait(createCloseInitiativeQueue(connection, config.queuePrefix));

  app.decorate('closeInitiativeQueue', queue);
  app.addHook('onClose', async () => {
    await closeQueueGracefully(queue);
    connection.disconnect();
  });
}
