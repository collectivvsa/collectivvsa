// Builds the web server: security headers, CORS, request logging that leaves out credentials, the database
// and Redis connections, the key manager, and every route.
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
import { SEAT_CHANGE_ROUTES, publishCommitted } from './realtime/publish.js';
import { registerRealtimeGateway } from './realtime/gateway.js';
import { registerSsoRoutes } from './auth/sso/routes.js';
import { registerAdminDb } from './plugins/adminDb.js';
import { registerApproverDb } from './plugins/approverDb.js';
import { registerApproverRoutes } from './admin/approverRoutes.js';
import { registerAdminRoutes } from './admin/routes.js';
import { registerChatRoutes } from './admin/chatRoutes.js';
import { registerConversationRoutes } from './admin/conversationRoutes.js';
import { registerCredentialRoutes } from './admin/credentialRoutes.js';
import { createErrorCounter } from './admin/errorCounter.js';
import { createRequestHours } from './admin/requestHours.js';
import { cloudRequestLogReader, type RequestLogReader } from './admin/requestLogReader.js';
import { lazyRequestLogReader, lazySiteDownloadsReader, registerRequestLogRoutes } from './admin/requestLogRoutes.js';
import { cloudSiteDownloadsReader, type SiteDownloadsReader } from './admin/siteDownloads.js';
import { requestLogKind } from './lib/requestLogKind.js';
import { touchOrganizerActivity } from './initiatives/repository.js';
import { countsAsLeadActivity } from './lib/leadActivity.js';
import { labelRequestLog, serializeReplyForLog, serializeRequestForLog } from './lib/requestLogSerializer.js';
import { serializeErrorForLog } from './lib/errorLogSerializer.js';
import { configureIpHashKey } from './lib/hashClientIp.js';
import { registerGroupKeyRoutes } from './groupKeys/routes.js';
import { registerRoomKeyRoutes } from './roomKeys/routes.js';
import { registerKnownKeyRoutes } from './knownKeys/routes.js';
import { registerSecondKeyRoutes } from './secondKeys/routes.js';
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
import { KEY_FORM_SQLSTATES, KeyFormRefused } from './secondKeys/repository.js';

export const INPUT_REFUSED_BY_DATABASE = new Set(['22P02', '22021', '22003', '22007', '22008', '22001']);

// Refuses to start without the token-signing secret, and keys the hashing of client IP addresses with it,
// so rate-limit keys hold a keyed hash of an address, never the address.
export interface BuildAppOptions {
  requestLogReader?: RequestLogReader | null;
  siteDownloadsReader?: SiteDownloadsReader | null;
}

export async function buildApp(config: Config, options: BuildAppOptions = {}): Promise<FastifyInstance> {
  if (!config.jwtSigningSecret) {
    throw new Error('buildApp requires config.jwtSigningSecret — it must be built with the api (or all) workload, not a worker.');
  }
  configureIpHashKey(config.jwtSigningSecret);

  const app = Fastify({
    trustProxy: config.trustProxy,
    requestTimeout: config.isTest ? 0 : 30_000,
    // Request log lines carry the method and route pattern, never the query string, and leave out the
    // Authorization and Cookie headers. Error log lines leave out the stored values a database error can
    // quote.
    logger: {
      level: config.isTest ? 'silent' : 'info',
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie'],
        censor: '[redacted]',
      },
      serializers: {
        req: serializeRequestForLog,
        res: serializeReplyForLog,
        err: serializeErrorForLog,
      },
      formatters: {
        log: labelRequestLog,
      },
    },
  });

  // An unexpected error is answered only with internal_error, and its details go to the server log and to
  // the error reporter when one is configured. A value the database refuses for its form (an ID that is
  // not one, a NUL character, a number or date out of range, overlong text) is answered as invalid_input.
  app.setErrorHandler((error: FastifyError, request, reply) => {
    const pgCode = (error as { code?: unknown }).code;
    if (typeof pgCode === 'string' && INPUT_REFUSED_BY_DATABASE.has(pgCode)) {
      request.log.warn({ err: error, pgCode }, 'malformed_input_reached_database');
      reply.code(400).send({ error: 'invalid_input' });
      return;
    }
    // A key copy in a form this member has moved on from, or a second half left behind: refused whole, with its code.
    const keyForm = error instanceof KeyFormRefused ? error.code : typeof pgCode === 'string' ? KEY_FORM_SQLSTATES.get(pgCode) : undefined;
    if (keyForm) {
      reply.code(409).send({ error: keyForm });
      return;
    }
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

  // Compresses text and JSON responses, except those of routes that carry a credential. Compressed request
  // bodies are not accepted.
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

  // With the development key manager only, each request gets its own cache of keys, cleared once the
  // response is sent.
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

  // Security headers on every answer. The server's own content policy allows nothing to load or render,
  // since it serves no pages.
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

  // Every answer carries Cache-Control: no-store unless its route sets its own caching.
  app.addHook('onSend', async (_request, reply, payload) => {
    if (!reply.hasHeader('cache-control')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  await app.register(cookie);
  // Two CORS allow-lists, chosen by path: the operator console's origins for /admin routes and the member
  // app's for the rest, each an exact list. With no operator origins configured, /admin allows no origin.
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

  // The web server's own database pool, under its restricted role, then Redis, the key manager limited to
  // the web server's operations, and the mail sender.
  await registerDb(app, config.databaseUrl);
  await registerRedis(app, config.redisUrl);
  // The hourly counts behind the console's request log, written to Redis once a minute and once more as
  // the server stops.
  app.decorate('requestHours', createRequestHours(app.redis));
  if (!config.isTest) app.requestHours.start();
  app.addHook('onClose', async () => {
    app.requestHours.stop();
    await app.requestHours.flush().catch(() => undefined);
  });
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
  await registerSecondKeyRoutes(app, config);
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
  await registerRealtimeGateway(app, config);
  await registerSsoRoutes(app, config);

  // The operator console's routes and their own pool under the operator role, only when configured. The
  // approval of legal requests gets a separate pool under a role that can only check approvers and record
  // approvals.
  if (config.admin) {
    await registerAdminDb(app, config.admin.databaseUrl);
    await registerAdminRoutes(app, config);
    await registerConversationRoutes(app, config);
    await registerChatRoutes(app, config);
    await registerCredentialRoutes(app, config);
    const view = config.admin.requestLogView;
    const site = config.admin.hostingSite;
    await registerRequestLogRoutes(
      app,
      config,
      options.requestLogReader !== undefined
        ? options.requestLogReader
        : view
          ? lazyRequestLogReader(() => cloudRequestLogReader(view))
          : null,
      options.siteDownloadsReader !== undefined
        ? options.siteDownloadsReader
        : site
          ? lazySiteDownloadsReader(() => cloudSiteDownloadsReader(site))
          : null,
    );
    if (config.complianceApproverDatabaseUrl) {
      await registerApproverDb(app, config.complianceApproverDatabaseUrl);
      await registerApproverRoutes(app, config);
    }
  }

  await registerBroadcastRoutes(app, config);
  await registerReportRoutes(app, config);

  // Counts responses by method, route pattern and status class only, for the operator console.
  // And what signed-in members and organizers call is counted per hour for the console's request log, the
  // only way those calls appear there.
  app.addHook('onResponse', async (request, reply) => {
    app.errorCounter.record(request.method, request.routeOptions?.url, reply.statusCode);
    const route = request.routeOptions?.url;
    if (route !== undefined && requestLogKind(request, reply.statusCode) === 'hourly') {
      app.requestHours.record(request.method, route, reply.statusCode);
    }
  });

  // After a change to the organizer's seat or to the organizing team succeeds, the team's apps are told.
  app.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode >= 300) return;
    const route = `${request.method} ${request.routeOptions?.url ?? ''}`;
    if (!SEAT_CHANGE_ROUTES.has(route)) return;
    const initiativeId = (request.params as { id?: string } | undefined)?.id ?? request.auth?.initiativeId;
    if (!initiativeId) return;
    await publishCommitted(app.redis, request.log, initiativeId, { type: 'team_changed' }, 'lead', `a seat or team change (${route})`);
  });

  // After a successful write by an organizer session, other than reads and the app's own upkeep, the
  // group's inactivity clock is reset. A failure here is ignored.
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
