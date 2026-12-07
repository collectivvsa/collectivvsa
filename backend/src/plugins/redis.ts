import type { FastifyInstance } from 'fastify';
import { createRedisClient } from '../lib/redis.js';

export async function registerRedis(app: FastifyInstance, redisUrl: string): Promise<void> {
  const redis = createRedisClient(redisUrl);
  app.decorate('redis', redis);
  app.addHook('onClose', async () => {
    redis.disconnect();
  });
}
