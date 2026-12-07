import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { createBullMqRedisClient } from '../lib/redis.js';
import { closeQueueGracefully } from '../lib/queueShutdown.js';
import { createPollCollapseQueue } from '../posts/pollCollapseQueue.js';

export async function registerPollCollapseQueue(
  app: FastifyInstance,
  config: Pick<Config, 'redisUrl' | 'queuePrefix'>,
): Promise<void> {
  const connection = createBullMqRedisClient(config.redisUrl);
  const queue = createPollCollapseQueue(connection, config.queuePrefix);

  app.decorate('pollCollapseQueue', queue);
  app.addHook('onClose', async () => {
    await closeQueueGracefully(queue);
    connection.disconnect();
  });
}
