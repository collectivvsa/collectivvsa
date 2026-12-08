// Web Push routes. The member and role come from the session. A subscription is encrypted under the
// contact key before it is stored, and the web server cannot read the encrypted value back.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { organizerCredentialStillLive } from '../auth/organizerCredentials.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { WRITE_LIMITS } from '../lib/rateLimits.js';
import { findInitiativeById, mutateUnlessInitiativeFrozen } from '../initiatives/repository.js';
import { callerOwnsEndpoint, deletePushSubscription, hashEndpoint, savePushSubscription } from './repository.js';
import { enqueueTestPush } from '../notifications/queue.js';
import { isAllowedPushEndpoint } from './endpointGuard.js';
import { LOCALES, type Locale } from '../i18n/locale.js';

const MAX_ENDPOINT = 2048;
const MAX_KEY = 256;

interface PushSubscriptionJson {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const subscribeSchema = {
  body: {
    type: 'object',
    required: ['subscription'],
    additionalProperties: false,
    properties: {
      lang: { type: 'string', enum: [...LOCALES] },
      subscription: {
        type: 'object',
        required: ['endpoint', 'keys'],
        additionalProperties: true,
        properties: {
          endpoint: { type: 'string', minLength: 1, maxLength: MAX_ENDPOINT },
          keys: {
            type: 'object',
            required: ['p256dh', 'auth'],
            additionalProperties: false,
            properties: {
              p256dh: { type: 'string', minLength: 1, maxLength: MAX_KEY },
              auth: { type: 'string', minLength: 1, maxLength: MAX_KEY },
            },
          },
        },
      },
    },
  },
} as const;

const unsubscribeSchema = {
  body: {
    type: 'object',
    required: ['endpoint'],
    additionalProperties: false,
    properties: { endpoint: { type: 'string', minLength: 1, maxLength: MAX_ENDPOINT } },
  },
} as const;

function subjectKey(auth: { role: 'participant' | 'organizer'; initiativeId: string; subjectId: string }) {
  return {
    initiativeId: auth.initiativeId,
    ownerRole: auth.role,
    participantId: auth.role === 'participant' ? auth.subjectId : null,
  };
}

export async function registerPushRoutes(app: FastifyInstance, config: Config): Promise<void> {
  // The server's public push key, so a browser can subscribe.
  app.get('/push/public-key', { preHandler: requireAuth(config) }, async () => ({
    publicKey: config.webPush?.publicKey ?? null,
  }));

  const subscribeRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'push-sub', limits: WRITE_LIMITS, identify: (req) => req.auth?.subjectId ?? null },
  ]);

  // Saves a device's subscription: only its endpoint and keys, encrypted, once the endpoint passes the
  // list of push services. Refused while the group is frozen, under a legal hold or closing.
  app.post<{ Body: { subscription: PushSubscriptionJson; lang?: Locale } }>(
    '/push/subscriptions',
    { schema: subscribeSchema, preHandler: [requireAuth(config), subscribeRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      if (!config.webPush) {
        reply.code(503);
        return { error: 'push_not_configured' };
      }
      const initiative = await findInitiativeById(app.db, auth.initiativeId, app.keyManager);
      if (!initiative) {
        reply.code(404);
        return { error: 'initiative_not_found' };
      }
      const sub = { endpoint: request.body.subscription.endpoint, keys: request.body.subscription.keys };
      if (!isAllowedPushEndpoint(sub.endpoint)) {
        reply.code(400);
        return { error: 'invalid_push_endpoint' };
      }
      const subscriptionEnc = await app.keyManager.wrapDek(initiative.contactDekRef, JSON.stringify(sub));
      const outcome = await mutateUnlessInitiativeFrozen(app.db, auth.initiativeId, async (client) => {
        if (auth.role === 'organizer' && !(await organizerCredentialStillLive(client, auth, auth.initiativeId))) {
          return 'superseded' as const;
        }
        await savePushSubscription(client, subjectKey(auth), {
          endpointHash: hashEndpoint(sub.endpoint),
          subscriptionEnc,
          notifyLang: request.body.lang ?? null,
        });
        return 'saved' as const;
      });
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (outcome === 'superseded') {
        reply.code(403);
        return { error: 'session_superseded' };
      }
      reply.code(201);
      return { ok: true };
    },
  );

  // A test notification to one of the caller's own devices. Ownership is checked first, and the queued job
  // carries only the group and the endpoint hash.
  app.post<{ Body: { endpoint: string } }>(
    '/push/test',
    { schema: unsubscribeSchema, preHandler: [requireAuth(config), subscribeRateLimit] },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      if (!config.webPush) {
        reply.code(503);
        return { error: 'push_not_configured' };
      }
      const endpointHash = hashEndpoint(request.body.endpoint);
      if (!(await callerOwnsEndpoint(app.db, subjectKey(auth), endpointHash))) {
        reply.code(404);
        return { error: 'subscription_not_found' };
      }
      await enqueueTestPush(app.notificationQueue, { initiativeId: auth.initiativeId, endpointHash });
      reply.code(202);
      return { ok: true };
    },
  );

  // Removes a device's subscription, unless the group is frozen, under a legal hold or closing.
  app.post<{ Body: { endpoint: string } }>(
    '/push/subscriptions/delete',
    { schema: unsubscribeSchema, preHandler: requireAuth(config) },
    async (request, reply) => {
      const auth = request.auth;
      if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
        reply.code(403);
        return { error: 'members_only' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, auth.initiativeId, (client) =>
        deletePushSubscription(client, subjectKey(auth), hashEndpoint(request.body.endpoint)));
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      reply.code(204);
    },
  );
}
