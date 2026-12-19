// The web server's Redis connection, for short-lived state such as rate limits and email codes, closed
// with the server.
import type { FastifyInstance } from 'fastify';
import { createRedisClient } from '../lib/redis.js';

export async function registerRedis(app: FastifyInstance, redisUrl: string): Promise<void> {
  const redis = createRedisClient(redisUrl, 'api redis');
  app.decorate('redis', redis);
  app.addHook('onClose', async () => {
    redis.disconnect();
  });
}
