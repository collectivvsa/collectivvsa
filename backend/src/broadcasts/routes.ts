// Broadcast routes: members read the active broadcasts, and operators post, list, retract and restore
// them. A broadcast goes to everyone, so no member or group is chosen.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAuth } from '../auth/authenticate.js';
import { requireAdmin } from '../admin/authenticate.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { OPERATOR_BROADCAST_LIMITS } from '../lib/rateLimits.js';
import { logAdminAccess } from '../admin/repository.js';
import { enqueueBroadcastDigest } from '../notifications/queue.js';
import {
  createBroadcast,
  getBroadcastById,
  listActiveBroadcasts,
  listBroadcastsForAdmin,
  setBroadcastActive,
  DEFAULT_BROADCASTS_LIMIT,
  MAX_BROADCASTS_LIMIT,
  type BroadcastLevel,
  type Broadcast,
} from './repository.js';

const MAX_BODY = 4000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createSchema = {
  body: {
    type: 'object',
    required: ['body'],
    additionalProperties: false,
    properties: {
      body: { type: 'string', minLength: 1, maxLength: MAX_BODY },
      level: { type: 'string', enum: ['info', 'warning'] },
      expiresAt: { type: ['string', 'null'], format: 'date-time' },
    },
  },
} as const;

const listQuerySchema = {
  querystring: {
    type: 'object',
    additionalProperties: false,
    properties: {
      limit: { type: 'integer', minimum: 1, maximum: MAX_BROADCASTS_LIMIT },
      offset: { type: 'integer', minimum: 0, maximum: 100000 },
    },
  },
} as const;

const setActiveSchema = {
  body: {
    type: 'object',
    required: ['active'],
    additionalProperties: false,
    properties: { active: { type: 'boolean' } },
  },
} as const;

interface CreateBody {
  body: string;
  level?: BroadcastLevel;
  expiresAt?: string | null;
}

export async function registerBroadcastRoutes(app: FastifyInstance, config: Config): Promise<void> {
  // Any signed-in member or organizer gets the active broadcasts.
  app.get('/broadcasts', { preHandler: requireAuth(config) }, async (request, reply) => {
    const auth = request.auth;
    if (!auth || (auth.role !== 'participant' && auth.role !== 'organizer')) {
      reply.code(403);
      return { error: 'members_only' };
    }
    const broadcasts = await listActiveBroadcasts(app.db);
    return { broadcasts };
  });

  const admin = config.admin;
  const adminDb = app.adminDb;
  if (!admin || !adminDb) return;

  const authGate = requireAdmin(admin);
  const createRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'operator-broadcast', limits: OPERATOR_BROADCAST_LIMITS, identify: (req) => req.admin?.adminId ?? null },
  ]);

  // An operator posts a broadcast. Only an important one (warning) is also queued for the notification
  // sender, and an information one stays in the app. Posting is logged and limited per operator.
  app.post<{ Body: CreateBody }>(
    '/admin/broadcasts',
    { schema: createSchema, preHandler: [authGate, createRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const body = request.body.body.trim();
      if (!body) {
        reply.code(400);
        return { error: 'empty_message' };
      }
      const level: BroadcastLevel = request.body.level ?? 'info';
      const expiresAt = request.body.expiresAt ?? null;
      const { id, createdAt } = await createBroadcast(adminDb, { adminId: request.admin.adminId, body, level, expiresAt });
      if (level === 'warning') {
        try {
          await enqueueBroadcastDigest(app.notificationQueue, id);
        } catch (err) {
          app.log.warn({ err, broadcastId: id }, 'broadcast committed but the digest enqueue failed; the banner is live with no external fan-out');
        }
      }
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/broadcasts', 201).catch(() => undefined);
      let broadcast: Broadcast | null = null;
      try {
        broadcast = await getBroadcastById(adminDb, id);
      } catch (err) {
        app.log.warn({ err, broadcastId: id }, 'broadcast committed but the read-back failed; returning the minimal record');
      }
      reply.code(201);
      const fallback: Broadcast = {
        id,
        body,
        level,
        active: true,
        expiresAt,
        createdAt,
        authorDisplayName: null,
        authorAvatar: null,
        authorEmblemColor: null,
      };
      return { broadcast: broadcast ?? fallback };
    },
  );

  // The operators' full list, retracted and expired ones included. Each read is logged.
  app.get<{ Querystring: { limit?: number; offset?: number } }>(
    '/admin/broadcasts',
    { schema: listQuerySchema, preHandler: authGate },
    async (request) => {
      const { broadcasts, hasMore } = await listBroadcastsForAdmin(adminDb, {
        limit: request.query.limit ?? DEFAULT_BROADCASTS_LIMIT,
        offset: request.query.offset ?? 0,
      });
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/broadcasts', 200).catch(() => undefined);
      }
      return { broadcasts, hasMore };
    },
  );

  // Retracts or restores a broadcast. Each change is logged.
  app.patch<{ Params: { id: string }; Body: { active: boolean } }>(
    '/admin/broadcasts/:id',
    { schema: setActiveSchema, preHandler: authGate },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.id)) {
        reply.code(404);
        return { error: 'not_found' };
      }
      const broadcast = await setBroadcastActive(adminDb, request.params.id, request.body.active);
      if (!broadcast) {
        reply.code(404);
        return { error: 'not_found' };
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/broadcasts/:id', 200).catch(() => undefined);
      }
      return { broadcast };
    },
  );
}
