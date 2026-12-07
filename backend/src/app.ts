import { STATUS_CODES } from 'node:http';
import { constants } from 'node:zlib';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import compress from '@fastify/compress';
import { neverCompressed } from './lib/neverCompressed.js';
import { clearDekCache, runWithDekCache, type DekCaches } from './secrets/requestDekCache.js';
import type { Config } from './config.js';
import { reportError } from './lib/errorReporter.js';
import { registerDb } from './plugins/db.js';
import { registerRedis } from './plugins/redis.js';
import { registerKeyManager } from './plugins/keyManager.js';
import { registerEmailSender } from './plugins/emailSender.js';
import { createContentScanner } from './posts/contentScanner.js';
import { registerRealtime } from './plugins/realtime.js';
import { registerNotificationQueue } from './plugins/notificationQueue.js';
import { registerCloseInitiativeQueue } from './plugins/closeInitiativeQueue.js';
import { registerPollCollapseQueue } from './plugins/pollCollapseQueue.js';
import { registerHealthRoutes } from './health.js';
import { registerInitiativeRoutes } from './initiatives/routes.js';
import { registerOrganizerAuthRoutes } from './auth/organizerRoutes.js';
import { registerOrganizerHandoverRoutes } from './auth/organizerHandoverRoutes.js';
import { registerOrganizerReturnRoutes } from './auth/organizerReturnRoutes.js';
import { registerParticipantAuthRoutes } from './auth/participantRoutes.js';
import { registerEmailAuthRoutes } from './auth/emailAuthRoutes.js';
import { registerSentCodeRoutes } from './auth/sentCode/routes.js';
import { registerOrganizerEmailRoutes } from './auth/organizerEmailRoutes.js';
import { registerParticipantRoutes } from './participants/routes.js';
import { registerPostRoutes } from './posts/routes.js';
import { registerBookmarkRoutes } from './posts/bookmarkRoutes.js';
import { registerDocumentRoutes } from './documents/routes.js';
import { registerSupportRoutes } from './support/routes.js';
import { registerSearchRoutes } from './search/routes.js';
import { registerAdsRoutes } from './ads/routes.js';
import { registerBroadcastRoutes } from './broadcasts/routes.js';
import { registerPushRoutes } from './push/routes.js';
import { registerReportRoutes } from './reports/routes.js';
import { registerCheckinRoutes } from './checkin/routes.js';
import { registerVouchRoutes } from './vouch/routes.js';
import { registerVouchSigningRoutes } from './vouch/signingRoutes.js';
import { registerNoShortcutsRoutes } from './noShortcuts/routes.js';
import { registerVerifiedEventRoutes } from './verified/routes.js';
import { registerStrikeShiftRoutes } from './strike/shiftRoutes.js';
import { registerDisplaySettingsRoutes } from './participants/displaySettingsRoutes.js';
import { setCountsSnapshottedResolver } from './realtime/publish.js';
import { readJoiningSettings } from './initiatives/repository.js';
import { countsAreSplit } from './vouch/counts.js';
import { registerRealtimeGateway } from './realtime/gateway.js';
import { registerSsoRoutes } from './auth/sso/routes.js';
import { registerAdminDb } from './plugins/adminDb.js';
import { registerApproverDb } from './plugins/approverDb.js';
import { registerApproverRoutes } from './admin/approverRoutes.js';
import { registerAdminRoutes } from './admin/routes.js';
import { createErrorCounter } from './admin/errorCounter.js';
import { touchOrganizerActivity } from './initiatives/repository.js';
import { countsAsLeadActivity } from './lib/leadActivity.js';
import { serializeRequestForLog } from './lib/requestLogSerializer.js';
import { serializeErrorForLog } from './lib/errorLogSerializer.js';
import { configureIpHashKey } from './lib/hashClientIp.js';
import { registerGroupKeyRoutes } from './groupKeys/routes.js';
import { registerRoomKeyRoutes } from './roomKeys/routes.js';
import { registerKnownKeyRoutes } from './knownKeys/routes.js';
import { registerVerifiedKeyRoutes } from './verifiedKeys/routes.js';
import { registerTeamKeyRoutes } from './teamKeys/routes.js';
import { registerHistoryRoutes } from './history/routes.js';
import { registerSealedSinceCheck } from './history/sealedSince.js';
import { registerHistoryFieldRoutes } from './history/fieldRoutes.js';
import { registerHistoryDocumentRoutes } from './history/documentRoutes.js';
import { registerHistoryTeamRoutes } from './history/teamRoutes.js';
import { registerHistorySuggestionRoutes } from './history/suggestionRoutes.js';
import { registerHistoryDoneRoutes } from './history/doneRoutes.js';
import { registerOwnBookmarkHistoryRoutes } from './history/ownBookmarkRoutes.js';
import { registerOwnLabelHistoryRoutes } from './history/ownLabelRoutes.js';
import { registerBlocklistLabelHistoryRoutes } from './history/blocklistLabelRoutes.js';

export async function buildApp(config: Config): Promise<FastifyInstance> {
  if (!config.jwtSigningSecret) {
    throw new Error('buildApp requires config.jwtSigningSecret — it must be built with the api (or all) workload, not a worker.');
  }
  configureIpHashKey(config.jwtSigningSecret);

  const app = Fastify({
    trustProxy: config.trustProxy,
    requestTimeout: config.isTest ? 0 : 30_000,
    logger: {
      level: config.isTest ? 'silent' : 'info',
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie'],
        censor: '[redacted]',
      },
      serializers: {
        req: serializeRequestForLog,
        err: serializeErrorForLog,
      },
    },
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode =
      typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'unhandled_error');
      reportError(error);
      reply.code(500).send({ error: 'internal_error' });
      return;
    }
    reply.code(statusCode).send({
      statusCode,
      error: STATUS_CODES[statusCode] ?? 'Error',
      message: error.message,
    });
  });

  await app.register(compress, {
    global: true,
    globalDecompression: false,
    encodings: ['br', 'gzip', 'deflate'],
    threshold: 1024,
    customTypes: /^text\/(?!event-stream)|(?:\+|\/)json(?:;|$)|(?:\+|\/)text(?:;|$)|(?:\+|\/)xml(?:;|$)/u,
    brotliOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } },
  });

  app.addHook('onRequest', async (request) => {
    if (neverCompressed(request.method, request.routeOptions?.url)) {
      request.headers['accept-encoding'] = 'identity';
    }
  });

  if (config.keyManagerProvider === 'dev') {
    const dekCachesByRequest = new WeakMap<FastifyRequest, DekCaches>();
    app.addHook('onRequest', (request, _reply, done) => {
      runWithDekCache((caches) => {
        dekCachesByRequest.set(request, caches);
        done();
      });
    });
    app.addHook('onResponse', async (request) => {
      const caches = dekCachesByRequest.get(request);
      if (!caches) return;
      dekCachesByRequest.delete(request);
      clearDekCache(caches);
    });
  }

  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'none'"],
        'form-action': ["'none'"],
      },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginEmbedderPolicy: false,
  });

  app.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('cache-control')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  await app.register(cookie);
  const memberOrigins = config.frontendOrigins;
  const adminOrigins = config.admin?.frontendOrigins ?? [];
  await app.register(cors, () => async (req: FastifyRequest) => {
    const path = req.url.split('?')[0] ?? '';
    const isAdmin = path === '/admin' || path.startsWith('/admin/');
    return {
      origin: isAdmin ? adminOrigins : memberOrigins,
      credentials: true,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    };
  });

  app.decorate('errorCounter', createErrorCounter());

  await registerDb(app, config.databaseUrl);
  await registerRedis(app, config.redisUrl);
  await registerKeyManager(app, config);
  app.decorate('contentScanner', createContentScanner(config));
  await registerEmailSender(app, config);
  await registerRealtime(app, config.redisUrl);
  await registerNotificationQueue(app, config);
  await registerCloseInitiativeQueue(app, config);
  await registerPollCollapseQueue(app, config);
  await registerHealthRoutes(app);
  await registerInitiativeRoutes(app, config);
  await registerOrganizerAuthRoutes(app, config);
  await registerOrganizerHandoverRoutes(app, config);
  await registerOrganizerReturnRoutes(app, config);
  await registerParticipantAuthRoutes(app, config);
  await registerEmailAuthRoutes(app);
  await registerSentCodeRoutes(app, config);
  await registerOrganizerEmailRoutes(app, config);
  await registerParticipantRoutes(app, config);
  await registerPostRoutes(app, config);
  await registerBookmarkRoutes(app, config);
  await registerDocumentRoutes(app, config);
  await registerSupportRoutes(app, config);
  registerSearchRoutes(app, config);
  await registerAdsRoutes(app);
  await registerPushRoutes(app, config);
  await registerCheckinRoutes(app, config);
  await registerVouchRoutes(app, config);
  await registerVouchSigningRoutes(app, config);
  await registerNoShortcutsRoutes(app, config);
  await registerVerifiedEventRoutes(app, config);
  await registerStrikeShiftRoutes(app, config);
  await registerDisplaySettingsRoutes(app, config);
  await registerGroupKeyRoutes(app, config);
  await registerRoomKeyRoutes(app, config);
  await registerKnownKeyRoutes(app, config);
  await registerVerifiedKeyRoutes(app, config);
  await registerTeamKeyRoutes(app, config);
  registerSealedSinceCheck(app, config);
  await registerHistoryRoutes(app, config);
  await registerHistoryFieldRoutes(app, config);
  await registerHistoryDocumentRoutes(app, config);
  await registerHistoryTeamRoutes(app, config);
  await registerHistorySuggestionRoutes(app, config);
  await registerHistoryDoneRoutes(app, config);
  await registerOwnBookmarkHistoryRoutes(app, config);
  await registerOwnLabelHistoryRoutes(app, config);
  await registerBlocklistLabelHistoryRoutes(app, config);
  const countsResolver = async (initiativeId: string): Promise<boolean> =>
    countsAreSplit(app.db, app.redis, initiativeId, (await readJoiningSettings(app.db, initiativeId, app.keyManager))?.codeIsEnough ?? false);
  setCountsSnapshottedResolver(countsResolver);
  app.addHook('onClose', async () => {
    setCountsSnapshottedResolver(null);
  });
  await registerRealtimeGateway(app, config);
  await registerSsoRoutes(app, config);

  if (config.admin) {
    await registerAdminDb(app, config.admin.databaseUrl);
    await registerAdminRoutes(app, config);
    if (config.complianceApproverDatabaseUrl) {
      await registerApproverDb(app, config.complianceApproverDatabaseUrl);
      await registerApproverRoutes(app, config);
    }
  }

  await registerBroadcastRoutes(app, config);
  await registerReportRoutes(app, config);

  app.addHook('onResponse', async (request, reply) => {
    app.errorCounter.record(request.method, request.routeOptions?.url, reply.statusCode);
  });

  app.addHook('onResponse', async (request, reply) => {
    const auth = request.auth;
    if (!auth || auth.role !== 'organizer') return;
    const method = request.method;
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
    if (!countsAsLeadActivity(method, request.routeOptions?.url)) return;
    if (reply.statusCode >= 400) return;
    try {
      await touchOrganizerActivity(app.db, auth.initiativeId);
    } catch {
    }
  });

  return app;
}
