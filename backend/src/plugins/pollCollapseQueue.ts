// The queue of poll collapse jobs, under this deployment's prefix, consumed in the web server's own
// process.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { createBullMqRedisClient } from '../lib/redis.js';
import { closeQueueGracefully } from '../lib/queueShutdown.js';
import { limitQueueWait } from '../lib/timeLimits.js';
import { createPollCollapseQueue } from '../posts/pollCollapseQueue.js';

export async function registerPollCollapseQueue(
  app: FastifyInstance,
  config: Pick<Config, 'redisUrl' | 'queuePrefix'>,
): Promise<void> {
  const connection = createBullMqRedisClient(config.redisUrl);
  const queue = limitQueueWait(createPollCollapseQueue(connection, config.queuePrefix));

  app.decorate('pollCollapseQueue', queue);
  app.addHook('onClose', async () => {
    await closeQueueGracefully(queue);
    connection.disconnect();
  });
}
