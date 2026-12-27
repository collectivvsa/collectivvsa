// Opens the Redis connections the server processes use.
import { Redis } from 'ioredis';
import { logConnectionErrors } from './connectionErrors.js';
import { REDIS_COMMAND_MS, REDIS_SOCKET_MS } from './timeLimits.js';

export function createRedisClient(redisUrl: string, connection = 'redis'): Redis {
  return logConnectionErrors(
    new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      commandTimeout: REDIS_COMMAND_MS,
      socketTimeout: REDIS_SOCKET_MS,
    }),
    connection,
  );
}

export function createBullMqRedisClient(redisUrl: string): Redis {
  return new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  });
}
