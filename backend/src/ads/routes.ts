// A public endpoint, with no sign-in, that adds one to an ad-page event's count for the day.
// Requests are limited per IP.
import type { FastifyInstance } from 'fastify';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { ADS_EVENT_LIMITS } from '../lib/rateLimits.js';
import { ADS_EVENTS, recordAdsEvent, type AdsEvent } from './repository.js';

const eventSchema = {
  body: {
    type: 'object',
    required: ['event'],
    additionalProperties: false,
    properties: { event: { type: 'string', enum: [...ADS_EVENTS] } },
  },
} as const;

interface EventBody {
  event: AdsEvent;
}

export async function registerAdsRoutes(app: FastifyInstance): Promise<void> {
  const eventRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'ads-event:ip', limits: ADS_EVENT_LIMITS, identify: byIp },
  ]);

  app.post<{ Body: EventBody }>(
    '/ads/event',
    { schema: eventSchema, preHandler: eventRateLimit },
    async (request) => {
      await recordAdsEvent(app.db, request.body.event);
      return { ok: true };
    },
  );
}
