import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import argon2 from 'argon2';
import type { Config } from '../config.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { hashClientIp } from '../lib/hashClientIp.js';
import { LOGIN_LIMITS, SUPPORT_AVATAR_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { ADMIN_REFRESH_COOKIE, clearAdminRefreshCookie, setAdminRefreshCookie } from '../auth/cookies.js';
import { requireAdmin } from './authenticate.js';
import { dismissOperatorReferences, listOperatorReferences } from './operatorChatMentions.js';
import {
  findAdminByUsername,
  getAdminProfile,
  getSupportAvatarImage,
  listTeamMembers,
  logAdminAccess,
  recordFailedLogin,
  recordSuccessfulLogin,
  storeSupportAvatarImage,
  updateAdminProfile,
} from './repository.js';
import { AVATAR_KEYS } from '../avatars.js';
import { AVATAR_COLOR_KEYS, generateSilhouetteTile, generateSilhouetteTiles } from './supportAvatarTiles.js';
import { getAdsFunnel, getAdsRevenue, setAdsRevenue } from '../ads/repository.js';
import { issueAdminSession, revokeAdminRefreshToken, rotateAdminRefreshToken } from './session.js';
import { decryptTotpSecret } from './totpSecret.js';
import { verifyTotp } from './totp.js';
import { getUsageMetrics, type UsageMetrics } from './metrics.js';
import { getSystemHealth } from './systemHealth.js';
import { SEARCH_MAX_QUERY, SEARCH_MIN_QUERY, searchSupportThread } from '../search/repository.js';
import {
  countConversationsAwaitingReply,
  getContentDekRefByHandle,
  getInitiativeIdByHandle,
  getSupportNote,
  getThreadByHandle,
  insertAdminReply,
  editAdminReply,
  deleteAdminReply,
  listConversationsForAdmin,
  setSupportNote,
  DEFAULT_CONVERSATIONS_LIMIT,
  DEFAULT_THREAD_LIMIT,
  MAX_CONVERSATIONS_LIMIT,
  MAX_THREAD_LIMIT,
  refsAwaitingAuthorReply,
} from '../support/repository.js';
import { countOpenReports } from '../reports/repository.js';
import { readAppearanceCounts } from './appearancePicks.js';
import { countFrozenInitiatives, mutateUnlessInitiativeFrozen, mutateUnlessInitiativeClosing } from '../initiatives/repository.js';
import {
  deleteOperatorChatMessage,
  editOperatorChatMessage,
  getOperatorChatMessage,
  listOperatorChatMessages,
  listRepliesToOperatorChatMessage,
  postOperatorChatMessage,
  searchOperatorChatMessages,
  OPERATOR_CHAT_MAX_BODY,
  OPERATOR_CHAT_MAX_LIMIT,
} from './operatorChatRepository.js';
import {
  bookmarksForOperator,
  removeOperatorChatBookmark,
  setOperatorChatBookmark,
  MAX_OPERATOR_BOOKMARK_NAME,
  type OperatorBookmarkScope,
} from './operatorChatBookmarks.js';

const DEFAULT_OPERATOR_CHAT_LIMIT = 50;

const MAX_ADMIN_NOTE = 4000;

const LOCK_THRESHOLD = 10;
const LOCK_MS = 15 * 60 * 1000;

const loginSchema = {
  body: {
    type: 'object',
    required: ['username', 'password', 'totp'],
    additionalProperties: false,
    properties: {
      username: { type: 'string', minLength: 1, maxLength: 128 },
      password: { type: 'string', minLength: 1, maxLength: 256 },
      totp: { type: 'string', minLength: 6, maxLength: 6 },
    },
  },
} as const;

interface LoginBody {
  username: string;
  password: string;
  totp: string;
}

let dummyHashCache: string | null = null;
async function dummyHash(): Promise<string> {
  if (!dummyHashCache) {
    dummyHashCache = await argon2.hash(randomBytes(16).toString('hex'));
  }
  return dummyHashCache;
}

export async function registerAdminRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const admin = config.admin;
  const adminDb = app.adminDb;
  if (!admin || !adminDb) {
    return;
  }

  const loginRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-login:ip', limits: LOGIN_LIMITS, identify: byIp },
  ]);
  const adminWriteRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-write', limits: WRITE_LIMITS, identify: (request) => request.admin?.adminId ?? null },
  ]);

  const adminIpFailKey = (id: string, ip: string): string => `admin-fails:${id}:${ip}`;
  const adminIpLockKey = (id: string, ip: string): string => `admin-locked:${id}:${ip}`;
  const noteAdminIpFailure = async (id: string, ip: string): Promise<void> => {
    const fails = await app.redis.incr(adminIpFailKey(id, ip));
    if (fails === 1) await app.redis.pexpire(adminIpFailKey(id, ip), LOCK_MS);
    if (fails >= LOCK_THRESHOLD) await app.redis.set(adminIpLockKey(id, ip), '1', 'PX', LOCK_MS);
  };

  app.post<{ Body: LoginBody }>(
    '/admin/login',
    { schema: loginSchema, preHandler: loginRateLimit },
    async (request, reply) => {
      const { username, password, totp } = request.body;
      const clientIp = hashClientIp(request.ip);

      const account = await findAdminByUsername(adminDb, username);
      if (!account) {
        await argon2.verify(await dummyHash(), password).catch(() => false);
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      if (account.revoked_at) {
        await argon2.verify(account.password_hash, password).catch(() => false);
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      if (await app.redis.get(adminIpLockKey(account.id, clientIp))) {
        await argon2.verify(account.password_hash, password).catch(() => false);
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      const passwordOk = await argon2.verify(account.password_hash, password).catch(() => false);
      if (!passwordOk) {
        await recordFailedLogin(adminDb, account.id, LOCK_THRESHOLD, LOCK_MS);
        await noteAdminIpFailure(account.id, clientIp);
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      let totpOk = false;
      try {
        totpOk = verifyTotp(decryptTotpSecret(admin.totpEncKey, account.totp_secret_enc), totp);
      } catch {
        totpOk = false;
      }
      if (!totpOk) {
        await recordFailedLogin(adminDb, account.id, LOCK_THRESHOLD, LOCK_MS);
        await noteAdminIpFailure(account.id, clientIp);
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      const totpUsedKey = `totp-used:${account.id}:${totp}`;
      if ((await app.redis.set(totpUsedKey, '1', 'EX', 90, 'NX')) !== 'OK') {
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      await recordSuccessfulLogin(adminDb, account.id);
      await app.redis.del(adminIpFailKey(account.id, clientIp), adminIpLockKey(account.id, clientIp));
      const session = await issueAdminSession(adminDb, admin, account.id);
      setAdminRefreshCookie(reply, config, session.refreshToken, session.refreshExpiresAt);
      return { accessToken: session.accessToken };
    },
  );

  app.post('/admin/refresh', async (request, reply) => {
    const presented = request.cookies[ADMIN_REFRESH_COOKIE];
    if (!presented) {
      reply.code(401);
      return { error: 'missing_refresh_token' };
    }
    try {
      const rotated = await rotateAdminRefreshToken(adminDb, admin, presented);
      setAdminRefreshCookie(reply, config, rotated.refreshToken, rotated.refreshExpiresAt);
      return { accessToken: rotated.accessToken };
    } catch (err) {
      app.log.warn({ err }, 'admin refresh failed');
      clearAdminRefreshCookie(reply, config);
      reply.code(401);
      return { error: 'invalid_refresh_token' };
    }
  });

  app.post('/admin/logout', async (request, reply) => {
    const presented = request.cookies[ADMIN_REFRESH_COOKIE];
    let revoked = true;
    if (presented) {
      try {
        await revokeAdminRefreshToken(adminDb, presented);
      } catch {
        revoked = false;
      }
    }
    clearAdminRefreshCookie(reply, config);
    reply.code(revoked ? 204 : 503);
    return revoked ? undefined : { error: 'revoke_failed' };
  });

  const authGate = requireAdmin(admin);

  const METRICS_CACHE_KEY = 'admin:metrics';

  app.get('/admin/metrics', { preHandler: authGate }, async (request) => {
    const ttl = config.adminMetricsCacheSeconds;
    let metrics: UsageMetrics | null = null;
    if (ttl > 0) {
      try {
        const cached = await app.redis.get(METRICS_CACHE_KEY);
        if (cached) metrics = JSON.parse(cached) as UsageMetrics;
      } catch (err) {
        app.log.warn({ err }, 'admin metrics cache read failed; recomputing');
      }
    }
    if (!metrics) {
      metrics = await getUsageMetrics(adminDb, app.db, config.inactivityAutoDeleteDays);
      if (ttl > 0) {
        try {
          await app.redis.set(METRICS_CACHE_KEY, JSON.stringify(metrics), 'EX', ttl);
        } catch (err) {
          app.log.warn({ err }, 'admin metrics computed but caching it failed');
        }
      }
    }
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/metrics', 200).catch(() => undefined);
    }
    return metrics;
  });

  app.get('/admin/metrics/appearance', { preHandler: authGate }, async (request) => {
    const counts = await readAppearanceCounts(adminDb, app.redis);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/metrics/appearance', 200).catch(() => undefined);
    }
    return counts;
  });

  app.get('/admin/system', { preHandler: authGate }, async (request) => {
    const health = await getSystemHealth(app);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/system', 200).catch(() => undefined);
    }
    return health;
  });

  app.get('/admin/queue-counts', { preHandler: authGate }, async () => {
    const [openReports, awaitingSupport, frozenInitiatives, awaitingAuthorReply] = await Promise.all([
      countOpenReports(adminDb),
      countConversationsAwaitingReply(adminDb),
      countFrozenInitiatives(app.db),
      refsAwaitingAuthorReply(app.db).then((refs) => refs.length),
    ]);
    return { openReports, awaitingSupport, frozenInitiatives, awaitingAuthorReply };
  });

  const ADS_METRICS_DAYS = 30;

  app.get('/admin/ads', { preHandler: authGate }, async () => {
    const [funnel, revenue] = await Promise.all([
      getAdsFunnel(adminDb, ADS_METRICS_DAYS),
      getAdsRevenue(adminDb, ADS_METRICS_DAYS),
    ]);
    const revenueTotalCents = revenue.reduce((sum, r) => sum + r.revenueCents, 0);
    return { days: ADS_METRICS_DAYS, funnel, revenue, revenueTotalCents };
  });

  const adsRevenueSchema = {
    body: {
      type: 'object',
      required: ['day', 'revenueCents'],
      additionalProperties: false,
      properties: {
        day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
        revenueCents: { type: 'integer', minimum: 0 },
        impressions: { type: ['integer', 'null'], minimum: 0 },
        note: { type: ['string', 'null'], maxLength: 500 },
      },
    },
  } as const;

  app.post<{ Body: { day: string; revenueCents: number; impressions?: number | null; note?: string | null } }>(
    '/admin/ads/revenue',
    { schema: adsRevenueSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      await setAdsRevenue(adminDb, {
        day: request.body.day,
        revenueCents: request.body.revenueCents,
        impressions: request.body.impressions ?? null,
        note: request.body.note ?? null,
        adminId: request.admin.adminId,
      });
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/ads/revenue', 201).catch(() => undefined);
      reply.code(201);
      return { ok: true };
    },
  );

  const supportReplySchema = {
    body: {
      type: 'object',
      required: ['body'],
      additionalProperties: false,
      properties: { body: { type: 'string', minLength: 1, maxLength: 4000 } },
    },
  } as const;

  const supportEditSchema = supportReplySchema;

  const profileSchema = {
    body: {
      type: 'object',
      additionalProperties: false,
      properties: {
        supportDisplayName: { type: ['string', 'null'], maxLength: 60 },
        supportAvatar: { type: ['string', 'null'] },
        supportEmblemColor: { type: ['string', 'null'], maxLength: 20 },
        realName: { type: ['string', 'null'], maxLength: 120 },
        contactEmail: { type: ['string', 'null'], maxLength: 200 },
      },
    },
  } as const;

  const emptyProfile = {
    username: '',
    supportDisplayName: null,
    supportAvatar: null,
    supportEmblemColor: null,
    realName: null,
    contactEmail: null,
  };
  const clean = (v: string | null | undefined): string | null => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);

  app.get('/admin/profile', { preHandler: authGate }, async (request) => {
    const profile = request.admin ? await getAdminProfile(adminDb, request.admin.adminId) : null;
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/profile', 200).catch(() => undefined);
    }
    return profile ?? emptyProfile;
  });

  app.patch<{
    Body: {
      supportDisplayName?: string | null;
      supportAvatar?: string | null;
      supportEmblemColor?: string | null;
      realName?: string | null;
      contactEmail?: string | null;
    };
  }>(
    '/admin/profile',
    { schema: profileSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const update: Parameters<typeof updateAdminProfile>[2] = {};

      if ('supportDisplayName' in request.body) {
        update.supportDisplayName = clean(request.body.supportDisplayName);
      }
      if ('supportEmblemColor' in request.body) {
        const color = request.body.supportEmblemColor ?? null;
        if (color !== null && !color.split(':').every((part) => AVATAR_COLOR_KEYS.includes(part))) {
          reply.code(400);
          return { error: 'invalid_emblem_color' };
        }
        if (color !== null && color.split(':').length > 2) {
          reply.code(400);
          return { error: 'invalid_emblem_color' };
        }
        update.supportEmblemColor = color;
      }
      if ('supportAvatar' in request.body) {
        const avatar = request.body.supportAvatar ?? null;
        if (avatar && avatar.startsWith('custom')) {
          const img = await getSupportAvatarImage(adminDb, request.admin.adminId);
          if (!img) {
            reply.code(400);
            return { error: 'invalid_avatar' };
          }
          update.supportAvatar = 'custom';
        } else if (avatar === null || AVATAR_KEYS.includes(avatar)) {
          update.supportAvatar = avatar;
        } else {
          reply.code(400);
          return { error: 'invalid_avatar' };
        }
      }
      if ('realName' in request.body) update.realName = clean(request.body.realName);
      if ('contactEmail' in request.body) update.contactEmail = clean(request.body.contactEmail);

      await updateAdminProfile(adminDb, request.admin.adminId, update);
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/profile', 200).catch(() => undefined);
      const profile = await getAdminProfile(adminDb, request.admin.adminId);
      return profile ?? emptyProfile;
    },
  );

  const avatarUploadSchema = {
    body: {
      type: 'object',
      required: ['imageBase64'],
      additionalProperties: false,
      properties: { imageBase64: { type: 'string', minLength: 1, maxLength: 11_000_000 } },
    },
  } as const;

  app.post<{ Body: { imageBase64: string } }>(
    '/admin/support-avatar/preview',
    { schema: avatarUploadSchema, preHandler: authGate },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      let tiles;
      try {
        tiles = await generateSilhouetteTiles(Buffer.from(request.body.imageBase64, 'base64'));
      } catch {
        reply.code(400);
        return { error: 'invalid_image' };
      }
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/support-avatar/preview', 200).catch(() => undefined);
      return { tiles: tiles.map((t) => ({ color: t.color, dataUri: `data:image/png;base64,${t.png.toString('base64')}` })) };
    },
  );

  const avatarSaveSchema = {
    body: {
      type: 'object',
      required: ['imageBase64', 'color'],
      additionalProperties: false,
      properties: {
        imageBase64: { type: 'string', minLength: 1, maxLength: 11_000_000 },
        color: { type: 'string', enum: [...AVATAR_COLOR_KEYS] },
      },
    },
  } as const;

  app.post<{ Body: { imageBase64: string; color: string } }>(
    '/admin/support-avatar',
    { schema: avatarSaveSchema, preHandler: authGate },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      let png: Buffer;
      try {
        png = await generateSilhouetteTile(Buffer.from(request.body.imageBase64, 'base64'), request.body.color);
      } catch {
        reply.code(400);
        return { error: 'invalid_image' };
      }
      await storeSupportAvatarImage(adminDb, request.admin.adminId, 'image/png', png);
      const current = await getAdminProfile(adminDb, request.admin.adminId);
      await updateAdminProfile(adminDb, request.admin.adminId, {
        supportDisplayName: current?.supportDisplayName ?? null,
        supportAvatar: 'custom',
      });
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/support-avatar', 200).catch(() => undefined);
      return (
        (await getAdminProfile(adminDb, request.admin.adminId)) ?? { username: '', supportDisplayName: null, supportAvatar: 'custom' }
      );
    },
  );

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const supportAvatarRateLimit = rateLimit(app.redis, [
    { keyPrefix: 'support-avatar:ip', limits: SUPPORT_AVATAR_LIMITS, identify: byIp },
  ]);
  app.get<{ Params: { id: string } }>('/support-avatar/:id', { preHandler: supportAvatarRateLimit }, async (request, reply) => {
    const id = request.params.id.replace(/\.png$/i, '');
    if (!UUID_RE.test(id)) {
      reply.code(404);
      return { error: 'not_found' };
    }
    const img = await getSupportAvatarImage(app.db, id);
    if (!img) {
      reply.code(404);
      return { error: 'not_found' };
    }
    reply.header('Content-Type', img.mimeType);
    reply.header('Cache-Control', 'public, max-age=30');
    return reply.send(img.bytes);
  });

  const conversationsQuerySchema = {
    querystring: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: MAX_CONVERSATIONS_LIMIT },
        offset: { type: 'integer', minimum: 0 },
      },
    },
  } as const;
  const threadQuerySchema = {
    querystring: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: MAX_THREAD_LIMIT },
        beforeCreatedAt: { type: 'string', format: 'date-time' },
        beforeId: { type: 'string', maxLength: 64 },
        afterCreatedAt: { type: 'string', format: 'date-time' },
        afterId: { type: 'string', maxLength: 64 },
      },
    },
  } as const;

  app.get<{ Querystring: { limit?: number; offset?: number } }>(
    '/admin/support',
    { schema: conversationsQuerySchema, preHandler: authGate },
    async (request) => {
      const { conversations, hasMore } = await listConversationsForAdmin(adminDb, {
        limit: request.query.limit ?? DEFAULT_CONVERSATIONS_LIMIT,
        offset: request.query.offset ?? 0,
      });
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/support', 200).catch(() => undefined);
      }
      return { conversations, hasMore };
    },
  );

  app.get<{
    Params: { handle: string };
    Querystring: { limit?: number; beforeCreatedAt?: string; beforeId?: string; afterCreatedAt?: string; afterId?: string };
  }>(
    '/admin/support/:handle',
    { schema: threadQuerySchema, preHandler: authGate },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.handle)) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const { limit, beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
      const before = beforeCreatedAt && beforeId ? { createdAt: new Date(beforeCreatedAt), id: beforeId } : undefined;
      const after = afterCreatedAt && afterId ? { createdAt: new Date(afterCreatedAt), id: afterId } : undefined;
      const encMessages = await getThreadByHandle(adminDb, request.params.handle, {
        limit: limit ?? DEFAULT_THREAD_LIMIT,
        before,
        after,
      });
      const dekRef = await getContentDekRefByHandle(app.db, request.params.handle);
      const messages = await Promise.all(
        encMessages.map(async ({ bodyEnc, adminId, ...m }) => ({
          ...m,
          mine: adminId !== null && adminId === request.admin?.adminId,
          body: dekRef ? await app.keyManager.unwrapDek(dekRef, bodyEnc).catch(() => '[unavailable]') : '[unavailable]',
        })),
      );
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/support/:handle', 200).catch(() => undefined);
      }
      return { messages };
    },
  );

  app.post<{ Params: { handle: string }; Body: { query: string; cursor?: { createdAt: string; id: string } } }>(
    '/admin/support/:handle/search',
    {
      schema: {
        body: {
          type: 'object',
          required: ['query'],
          additionalProperties: false,
          properties: {
            query: { type: 'string', minLength: SEARCH_MIN_QUERY, maxLength: SEARCH_MAX_QUERY },
            cursor: {
              type: 'object',
              required: ['createdAt', 'id'],
              additionalProperties: false,
              properties: { createdAt: { type: 'string', format: 'date-time' }, id: { type: 'string', maxLength: 64 } },
            },
          },
        },
      },
      preHandler: authGate,
    },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.handle)) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const dekRef = await getContentDekRefByHandle(app.db, request.params.handle);
      if (!dekRef) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const page = await searchSupportThread(
        app.db,
        { handle: request.params.handle, query: request.body.query, cursor: request.body.cursor ?? null },
        (blob) => app.keyManager.unwrapDek(dekRef, blob),
      );
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/support/:handle/search', 200).catch(() => undefined);
      }
      return page;
    },
  );

  const noteSchema = {
    body: {
      type: 'object',
      required: ['note'],
      additionalProperties: false,
      properties: { note: { type: 'string', maxLength: MAX_ADMIN_NOTE } },
    },
  } as const;

  app.get<{ Params: { handle: string } }>('/admin/support/:handle/note', { preHandler: authGate }, async (request, reply) => {
    if (!UUID_RE.test(request.params.handle)) {
      reply.code(404);
      return { error: 'conversation_not_found' };
    }
    const note = await getSupportNote(app.db, request.params.handle, app.keyManager);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/support/:handle/note', 200).catch(() => undefined);
    }
    return { note };
  });

  app.patch<{ Params: { handle: string }; Body: { note: string } }>(
    '/admin/support/:handle/note',
    { schema: noteSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.handle)) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const initiativeId = await getInitiativeIdByHandle(app.db, request.params.handle);
      if (!initiativeId) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const outcome = await mutateUnlessInitiativeFrozen(app.db, initiativeId, (client) =>
        setSupportNote(client, request.params.handle, request.body.note, app.keyManager),
      );
      if (outcome === 'frozen') {
        reply.code(403);
        return { error: 'initiative_frozen' };
      }
      if (!outcome) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/support/:handle/note', 200).catch(() => undefined);
      }
      return { ok: true };
    },
  );

  app.post<{ Params: { handle: string }; Body: { body: string } }>(
    '/admin/support/:handle/reply',
    { schema: supportReplySchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.handle)) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const body = request.body.body.trim();
      if (!body) {
        reply.code(400);
        return { error: 'empty_message' };
      }
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const profile = await getAdminProfile(adminDb, request.admin.adminId);
      const initiativeId = await getInitiativeIdByHandle(app.db, request.params.handle);
      if (!initiativeId) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      const message = await mutateUnlessInitiativeClosing(app.db, initiativeId, (client) =>
        insertAdminReply(
          client,
          request.params.handle,
          body,
          {
            id: request.admin!.adminId,
            displayName: profile?.supportDisplayName ?? null,
            avatar: profile?.supportAvatar ?? null,
            emblemColor: profile?.supportEmblemColor ?? null,
          },
          app.keyManager,
        ),
      );
      if (message === 'closing') {
        reply.code(409);
        return { error: 'initiative_closing' };
      }
      if (!message) {
        reply.code(404);
        return { error: 'conversation_not_found' };
      }
      if (request.admin) {
        await logAdminAccess(adminDb, request.admin.adminId, '/admin/support/:handle/reply', 201).catch(() => undefined);
      }
      reply.code(201);
      return { message };
    },
  );

  app.post<{ Params: { handle: string; id: string }; Body: { body: string } }>(
    '/admin/support/:handle/messages/:id/edit',
    { schema: supportEditSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.handle) || !UUID_RE.test(request.params.id)) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const body = request.body.body.trim();
      if (!body) {
        reply.code(400);
        return { error: 'empty_message' };
      }
      const initiativeId = await getInitiativeIdByHandle(app.db, request.params.handle);
      if (!initiativeId) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      const ok = await mutateUnlessInitiativeClosing(app.db, initiativeId, (client) =>
        editAdminReply(
          client,
          request.params.handle,
          request.params.id,
          request.admin!.adminId,
          body,
          initiativeId,
          app.keyManager,
        ),
      );
      if (ok === 'closing') {
        reply.code(409);
        return { error: 'initiative_closing' };
      }
      if (!ok) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/support/:handle/messages/:id/edit', 200).catch(
        () => undefined,
      );
      return { ok: true };
    },
  );

  app.post<{ Params: { handle: string; id: string } }>(
    '/admin/support/:handle/messages/:id/delete',
    { preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!UUID_RE.test(request.params.handle) || !UUID_RE.test(request.params.id)) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const ok = await deleteAdminReply(app.db, request.params.handle, request.params.id, request.admin.adminId);
      if (!ok) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/support/:handle/messages/:id/delete', 200).catch(
        () => undefined,
      );
      return { ok: true };
    },
  );

  const operatorChatQuerySchema = {
    querystring: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: OPERATOR_CHAT_MAX_LIMIT },
        beforeCreatedAt: { type: 'string', format: 'date-time' },
        beforeId: { type: 'string', maxLength: 64 },
        afterCreatedAt: { type: 'string', format: 'date-time' },
        afterId: { type: 'string', maxLength: 64 },
      },
    },
  } as const;

  app.get<{
    Querystring: { limit?: number; beforeCreatedAt?: string; beforeId?: string; afterCreatedAt?: string; afterId?: string };
  }>(
    '/admin/operator-chat',
    { schema: operatorChatQuerySchema, preHandler: authGate },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const { limit, beforeCreatedAt, beforeId, afterCreatedAt, afterId } = request.query;
      const before = beforeCreatedAt && beforeId ? { createdAt: beforeCreatedAt, id: beforeId } : undefined;
      const after = afterCreatedAt && afterId ? { createdAt: afterCreatedAt, id: afterId } : undefined;
      const messages = await listOperatorChatMessages(adminDb, request.admin.adminId, {
        limit: limit ?? DEFAULT_OPERATOR_CHAT_LIMIT,
        before,
        after,
      });
      return { messages };
    },
  );

  const operatorChatSearchSchema = {
    body: {
      type: 'object',
      required: ['query'],
      additionalProperties: false,
      properties: {
        query: { type: 'string', minLength: SEARCH_MIN_QUERY, maxLength: SEARCH_MAX_QUERY },
        cursor: {
          type: 'object',
          required: ['createdAt', 'id'],
          additionalProperties: false,
          properties: { createdAt: { type: 'string', format: 'date-time' }, id: { type: 'string', maxLength: 64 } },
        },
      },
    },
  } as const;

  app.post<{ Body: { query: string; cursor?: { createdAt: string; id: string } } }>(
    '/admin/operator-chat/search',
    { schema: operatorChatSearchSchema, preHandler: authGate },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const page = await searchOperatorChatMessages(adminDb, {
        query: request.body.query,
        cursor: request.body.cursor ?? null,
      });
      if (!page) {
        reply.code(400);
        return { error: 'invalid_cursor' };
      }
      return page;
    },
  );

  const operatorChatPostSchema = {
    body: {
      type: 'object',
      required: ['body'],
      additionalProperties: false,
      properties: {
        body: { type: 'string', minLength: 1, maxLength: OPERATOR_CHAT_MAX_BODY },
        replyToId: { type: 'string', maxLength: 64 },
      },
    },
  } as const;
  const operatorChatEditSchema = {
    body: {
      type: 'object',
      required: ['body'],
      additionalProperties: false,
      properties: { body: { type: 'string', minLength: 1, maxLength: OPERATOR_CHAT_MAX_BODY } },
    },
  } as const;
  const operatorChatIdParams = { params: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } } } as const;

  app.post<{ Body: { body: string; replyToId?: string } }>(
    '/admin/operator-chat',
    { schema: operatorChatPostSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      const body = request.body.body.trim();
      if (!body) {
        reply.code(400);
        return { error: 'empty_message' };
      }
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const id = await postOperatorChatMessage(adminDb, request.admin.adminId, body, request.body.replyToId ?? null);
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/operator-chat', 201).catch(() => undefined);
      reply.code(201);
      return { ok: true, id };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/admin/operator-chat/:id',
    { schema: operatorChatIdParams, preHandler: authGate },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const message = await getOperatorChatMessage(adminDb, request.params.id, request.admin.adminId);
      if (!message) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      return { message };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/admin/operator-chat/:id/replies',
    { schema: operatorChatIdParams, preHandler: authGate },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const messages = await listRepliesToOperatorChatMessage(adminDb, request.params.id, request.admin.adminId);
      return { messages };
    },
  );

  app.get(
    '/admin/operator-chat/references',
    { preHandler: authGate },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      return listOperatorReferences(adminDb, request.admin.adminId);
    },
  );

  app.post(
    '/admin/operator-chat/references/dismiss',
    { preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      await dismissOperatorReferences(adminDb, request.admin.adminId);
      return { entries: [], total: 0 };
    },
  );

  app.patch<{ Body: { body: string }; Params: { id: string } }>(
    '/admin/operator-chat/:id',
    { schema: { ...operatorChatEditSchema, ...operatorChatIdParams }, preHandler: [authGate, adminWriteRateLimit] },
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
      const ok = await editOperatorChatMessage(adminDb, request.params.id, request.admin.adminId, body);
      if (!ok) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/operator-chat/:id', 200).catch(() => undefined);
      return { ok: true };
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/admin/operator-chat/:id',
    { schema: operatorChatIdParams, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const ok = await deleteOperatorChatMessage(adminDb, request.params.id, request.admin.adminId);
      if (!ok) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/operator-chat/:id', 204).catch(() => undefined);
      reply.code(204);
    },
  );

  app.get('/admin/operator-chat/bookmarks', { preHandler: authGate }, async (request, reply) => {
    if (!request.admin) {
      reply.code(401);
      return { error: 'unauthorized' };
    }
    const bookmarks = await bookmarksForOperator(adminDb, request.admin.adminId);
    return { bookmarks };
  });

  const operatorBookmarkBodySchema = {
    body: {
      type: 'object',
      required: ['name'],
      additionalProperties: false,
      properties: {
        name: { type: 'string', minLength: 1, maxLength: MAX_OPERATOR_BOOKMARK_NAME },
        scope: { type: 'string', enum: ['private', 'shared'] },
        highPriority: { type: 'boolean' },
      },
    },
    ...operatorChatIdParams,
  } as const;

  app.post<{ Params: { id: string }; Body: { name: string; scope?: OperatorBookmarkScope; highPriority?: boolean } }>(
    '/admin/operator-chat/:id/bookmark',
    { schema: operatorBookmarkBodySchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const name = request.body.name.trim();
      if (!name) {
        reply.code(400);
        return { error: 'name_required' };
      }
      const bookmark = await setOperatorChatBookmark(adminDb, {
        messageId: request.params.id,
        adminId: request.admin.adminId,
        name,
        scope: request.body.scope ?? 'private',
        highPriority: request.body.highPriority === true,
      });
      if (!bookmark) {
        reply.code(404);
        return { error: 'message_not_found' };
      }
      return { bookmark };
    },
  );

  app.post<{ Params: { id: string }; Body: { scope?: OperatorBookmarkScope } }>(
    '/admin/operator-chat/:id/bookmark/delete',
    { schema: operatorChatIdParams, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const removed = await removeOperatorChatBookmark(adminDb, {
        messageId: request.params.id,
        adminId: request.admin.adminId,
        scope: request.body?.scope ?? 'private',
      });
      return { removed };
    },
  );

  app.get('/admin/team', { preHandler: authGate }, async (request) => {
    const members = await listTeamMembers(adminDb);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/team', 200).catch(() => undefined);
    }
    return { members };
  });
}
