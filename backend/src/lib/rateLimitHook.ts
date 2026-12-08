// Applies rate-limit rules to a route. A limit per IP address uses a keyed hash of it, never the address
// itself.
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Redis } from 'ioredis';
import { consumeToken, type TokenBucketLimits } from './rateLimiter.js';
import { hashClientIp } from './hashClientIp.js';

export interface RateLimitRule {
  keyPrefix: string;
  limits: TokenBucketLimits;
  identify: (request: FastifyRequest) => string | null;
}

export const byIp: RateLimitRule['identify'] = (request) => hashClientIp(request.ip);

export function rateLimit(redis: Redis, rules: RateLimitRule[]) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    for (const rule of rules) {
      const id = rule.identify(request);
      if (id === null) {
        continue;
      }
      const allowed = await consumeToken(redis, `ratelimit:${rule.keyPrefix}:${id}`, rule.limits);
      if (!allowed) {
        reply.code(429).send({ error: 'too_many_requests' });
        return;
      }
    }
  };
}
