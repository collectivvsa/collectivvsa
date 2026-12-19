// Opens the Redis connections the server processes use.
import { Redis } from 'ioredis';
import { logConnectionErrors } from './connectionErrors.js';

export function createRedisClient(redisUrl: string, connection = 'redis'): Redis {
  return logConnectionErrors(
    new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
    }),
    connection,
  );
}

export function createBullMqRedisClient(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  });
}
