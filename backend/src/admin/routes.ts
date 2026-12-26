// The operator console's routes: sign-in, usage figures, system health, settings and the Team tab. All but
// sign-in, refresh, sign-out and the public avatar picture need a signed-in account. Members' conversations
// and the console's chats have their own files.
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import argon2 from 'argon2';
import type { Config } from '../config.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { hashClientIp } from '../lib/hashClientIp.js';
import { LOGIN_LIMITS, SUPPORT_AVATAR_LIMITS, WRITE_LIMITS } from '../lib/rateLimits.js';
import { ADMIN_REFRESH_COOKIE, clearAdminRefreshCookie, setAdminRefreshCookie } from '../auth/cookies.js';
import { requireAdmin } from './authenticate.js';
import {
  getOperatorNotificationSettings,
  saveOperatorNotificationSettings,
  settingsProblem,
  type OperatorNotificationSettings,
} from './notificationSettings.js';
import {
  adminStanding,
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
import { USED_CODE_SECONDS, usedCodeKey } from './credentialRoutes.js';
import { issueProvedAdminSession, revokeAdminRefreshToken, rotateAdminRefreshToken } from './session.js';
import { decryptTotpSecret } from './totpSecret.js';
import { verifyTotp } from './totp.js';
import { getUsageMetrics, type UsageMetrics } from './metrics.js';
import { getSystemHealth } from './systemHealth.js';
import { countConversationsAwaitingReply, refsAwaitingAuthorReply } from '../support/repository.js';
import { countOpenReports } from '../reports/repository.js';
import { readAppearanceCounts } from './appearancePicks.js';
import { countFrozenInitiatives } from '../initiatives/repository.js';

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

// An unknown username still costs a full argon2 check, so the response time does not show which
// usernames exist.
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

  // Sign-in needs the username, the password (checked against its argon2 hash) and a TOTP code not
  // used before. Every failure gets the same answer. Ten failures for one account from one
  // IP within 15 minutes lock that IP out of it for 15 minutes, recorded under a keyed hash of the IP.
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

      if ((await app.redis.set(usedCodeKey(account.id, totp), '1', 'EX', USED_CODE_SECONDS, 'NX')) !== 'OK') {
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      const session = await issueProvedAdminSession(adminDb, admin, account.id, account.credential_generation);
      if (!session) {
        reply.code(401);
        return { error: 'invalid_credentials' };
      }
      await recordSuccessfulLogin(adminDb, account.id);
      await app.redis.del(adminIpFailKey(account.id, clientIp), adminIpLockKey(account.id, clientIp));
      setAdminRefreshCookie(reply, config, session.refreshToken, session.refreshExpiresAt);
      return { accessToken: session.accessToken };
    },
  );

  // Refresh swaps the refresh cookie for a new one and a 15-minute access token.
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

  // Sign-out revokes every session of the operator and clears the cookie, even when the revoke fails,
  // and then says it failed.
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

  // Usage figures: counts across all groups, cached in Redis for a set number of seconds and shared by
  // every operator. Each read is logged.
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

  // How often each avatar and emblem has been picked, through the console's database role. Each read is
  // logged.
  app.get('/admin/metrics/appearance', { preHandler: authGate }, async (request) => {
    const counts = await readAppearanceCounts(adminDb, app.redis);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/metrics/appearance', 200).catch(() => undefined);
    }
    return counts;
  });

  // System health, with nothing about any group or member. Each read is logged.
  app.get('/admin/system', { preHandler: authGate }, async (request) => {
    const health = await getSystemHealth(app);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/system', 200).catch(() => undefined);
    }
    return health;
  });

  // Badge counts for the tabs: reported posts with an open report, member threads awaiting a reply,
  // groups frozen by an operator (legal holds are not counted) and withheld posts whose author wrote
  // last. Only the totals leave the server.
  app.get('/admin/queue-counts', { preHandler: authGate }, async () => {
    const [openReports, awaitingSupport, frozenInitiatives, awaitingAuthorReply] = await Promise.all([
      countOpenReports(adminDb),
      countConversationsAwaitingReply(adminDb, 'member'),
      countFrozenInitiatives(app.db),
      refsAwaitingAuthorReply(app.db).then((refs) => refs.length),
    ]);
    return { openReports, awaitingSupport, frozenInitiatives, awaitingAuthorReply };
  });

  // Ad counters for the last 30 days: event counts and the revenue an operator enters by hand per day,
  // linked to no group or member. Entering revenue is logged.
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

  // What kind of account is signed in and whether it still has to choose its own password and authenticator secret,
  // so the console shows the right screen. Read from the database.
  app.get('/admin/me', { preHandler: authGate }, async (request) => {
    const standing = await adminStanding(adminDb, request.admin!.adminId);
    return { role: standing.role ?? null, temporaryCredentials: standing.temporaryCredentials };
  });

  // The signed-in operator's own profile, read and changed for their session's account only. Reads and
  // changes are logged.
  app.get('/admin/profile', { preHandler: authGate }, async (request) => {
    const profile = request.admin ? await getAdminProfile(adminDb, request.admin.adminId) : null;
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/profile', 200).catch(() => undefined);
    }
    return profile ?? emptyProfile;
  });

  // Changes only the fields sent. An avatar must be from the app's set or the operator's stored tile,
  // and emblem colours from the app's list.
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

  const notificationSettingsSchema = {
    body: {
      type: 'object',
      required: ['notifyEmail', 'notifyContactUs', 'notifyReports', 'summaryHour', 'summaryTimeZone', 'language'],
      additionalProperties: false,
      properties: {
        notifyEmail: { type: ['string', 'null'], maxLength: 254 },
        notifyContactUs: { type: 'boolean' },
        notifyReports: { type: 'boolean' },
        summaryHour: { type: ['integer', 'null'], minimum: 0, maximum: 23 },
        summaryTimeZone: { type: ['string', 'null'], maxLength: 64 },
        language: { type: 'string', enum: ['en', 'es'] },
      },
    },
  } as const;

  // The signed-in operator's own notification email and choices. Read and changed for their account only,
  // and logged.
  app.get('/admin/notification-settings', { preHandler: authGate }, async (request, reply) => {
    if (!request.admin) {
      reply.code(401);
      return { error: 'unauthorized' };
    }
    const settings = await getOperatorNotificationSettings(adminDb, request.admin.adminId);
    await logAdminAccess(adminDb, request.admin.adminId, '/admin/notification-settings', 200).catch(() => undefined);
    return settings ?? { notifyEmail: null, notifyContactUs: false, notifyReports: false, summaryHour: null, summaryTimeZone: null, language: 'en' };
  });

  // Saves the whole set. Any choice needs an email, the summary an hour and a real time zone.
  app.put<{ Body: OperatorNotificationSettings }>(
    '/admin/notification-settings',
    { schema: notificationSettingsSchema, preHandler: [authGate, adminWriteRateLimit] },
    async (request, reply) => {
      if (!request.admin) {
        reply.code(401);
        return { error: 'unauthorized' };
      }
      const settings: OperatorNotificationSettings = {
        ...request.body,
        notifyEmail: clean(request.body.notifyEmail),
        summaryTimeZone: clean(request.body.summaryTimeZone),
      };
      const problem = settingsProblem(settings);
      if (problem) {
        reply.code(400);
        return { error: problem };
      }
      await saveOperatorNotificationSettings(adminDb, request.admin.adminId, settings);
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/notification-settings', 200).catch(() => undefined);
      return (await getOperatorNotificationSettings(adminDb, request.admin.adminId)) ?? settings;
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

  // Makes the coloured tiles from an uploaded picture and returns them. Nothing is stored.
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

  // Saving makes the chosen colour's tile again on the server from the upload, stores only that tile,
  // and sets it as the operator's avatar.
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

  // Anyone may fetch an operator's stored avatar tile by account ID, so members' apps can show it beside
  // replies. Requests are limited per IP.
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

  // The Team tab: every account, operators, approvers and labor organizers, with support name, avatar,
  // role, real name and contact email. For operators only, and each read is logged.
  app.get('/admin/team', { preHandler: authGate }, async (request) => {
    const members = await listTeamMembers(adminDb);
    if (request.admin) {
      await logAdminAccess(adminDb, request.admin.adminId, '/admin/team', 200).catch(() => undefined);
    }
    return { members };
  });
}
