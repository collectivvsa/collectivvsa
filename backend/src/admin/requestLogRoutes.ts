// The operator console's request log: the calls listed one by one, a page at a time, what signed-in members
// and organizers call, counted per hour, and how much the website sent each hour. Each opening is recorded
// in the operator access log.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { requireAdmin } from './authenticate.js';
import { logAdminAccess } from './repository.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { REQUEST_LOG_LIMITS } from '../lib/rateLimits.js';
import { RequestLogQueryError, type RequestLogAnswer, type RequestLogReader } from './requestLogReader.js';
import { readRequestHours } from './requestHours.js';
import type { SiteDownloadsReader } from './siteDownloads.js';

interface LogQuery {
  pageToken?: string;
  answer?: RequestLogAnswer;
  operator?: '0' | '1';
  uptime?: '0' | '1';
  route?: string;
  from?: string;
  to?: string;
}

interface HoursQuery {
  from?: string;
  to?: string;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export async function registerRequestLogRoutes(
  app: FastifyInstance,
  config: Config,
  reader: RequestLogReader | null,
  downloads: SiteDownloadsReader | null = null,
): Promise<void> {
  if (!config.admin) return;
  const authGate = requireAdmin(config.admin);
  const readLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-request-log', limits: REQUEST_LOG_LIMITS, identify: (request) => request.admin?.adminId ?? null },
  ]);

  // One page of the calls listed one by one, newest first, with Google's page token as the cursor. The
  // console's own calls and the uptime check's answered calls are left out unless asked for.
  app.get<{ Querystring: LogQuery }>(
    '/admin/request-log',
    {
      preHandler: [authGate, readLimit],
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            pageToken: { type: 'string', maxLength: 2048 },
            answer: { type: 'string', enum: ['all', 'errors', '4xx', '5xx'] },
            operator: { type: 'string', enum: ['0', '1'] },
            uptime: { type: 'string', enum: ['0', '1'] },
            route: { type: 'string', maxLength: 200 },
            from: { type: 'string', maxLength: 40 },
            to: { type: 'string', maxLength: 40 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!reader) {
        reply.code(503);
        return { error: 'request_log_unavailable' };
      }
      const q = request.query;
      try {
        const page = await reader({
          ...(q.pageToken ? { pageToken: q.pageToken } : {}),
          answer: q.answer ?? 'all',
          operator: q.operator === '1',
          uptime: q.uptime === '1',
          ...(q.route ? { route: q.route } : {}),
          ...(q.from ? { from: q.from } : {}),
          ...(q.to ? { to: q.to } : {}),
        });
        if (app.adminDb) await logAdminAccess(app.adminDb, request.admin!.adminId, '/admin/request-log', 200).catch(() => undefined);
        return page;
      } catch (err) {
        if (err instanceof RequestLogQueryError) {
          reply.code(400);
          return { error: 'invalid_query', field: err.field };
        }
        const status = (err as { response?: { status?: unknown } }).response?.status;
        request.log.warn({ googleStatus: typeof status === 'number' ? status : null }, 'request log read failed');
        reply.code(502);
        return { error: 'request_log_unreadable' };
      }
    },
  );

  // What signed-in members and organizers called, counted per hour for the last 7 days, newest hour first.
  app.get<{ Querystring: HoursQuery }>(
    '/admin/request-log/hourly',
    {
      preHandler: [authGate, readLimit],
      schema: {
        querystring: {
          type: 'object',
          additionalProperties: false,
          properties: {
            from: { type: 'string', maxLength: 40 },
            to: { type: 'string', maxLength: 40 },
          },
        },
      },
    },
    async (request, reply) => {
      const now = Date.now();
      const to = request.query.to ? new Date(request.query.to) : new Date(now);
      const from = request.query.from ? new Date(request.query.from) : new Date(now - WEEK_MS);
      if (Number.isNaN(to.getTime()) || Number.isNaN(from.getTime())) {
        reply.code(400);
        return { error: 'invalid_query' };
      }
      await app.requestHours.flush().catch(() => undefined);
      const hours = await readRequestHours(app.redis, from, to);
      if (app.adminDb) {
        await logAdminAccess(app.adminDb, request.admin!.adminId, '/admin/request-log/hourly', 200).catch(() => undefined);
      }
      return { hours };
    },
  );

  // How much the website sent, per hour, for the last 7 days, newest hour first. It takes no period: the
  // hour is the finest grain it ever asks Google for.
  app.get('/admin/request-log/downloads', { preHandler: [authGate, readLimit] }, async (request, reply) => {
    if (!downloads) {
      reply.code(503);
      return { error: 'site_downloads_unavailable' };
    }
    try {
      const hours = await downloads();
      if (app.adminDb) {
        await logAdminAccess(app.adminDb, request.admin!.adminId, '/admin/request-log/downloads', 200).catch(() => undefined);
      }
      return { hours };
    } catch (err) {
      const status = (err as { response?: { status?: unknown } }).response?.status;
      request.log.warn({ googleStatus: typeof status === 'number' ? status : null }, 'site downloads read failed');
      reply.code(502);
      return { error: 'site_downloads_unreadable' };
    }
  });
}

export function lazySiteDownloadsReader(make: () => Promise<SiteDownloadsReader>): SiteDownloadsReader {
  let made: Promise<SiteDownloadsReader> | null = null;
  return async (now) => {
    made ??= make().catch((err) => {
      made = null;
      throw err;
    });
    return (await made)(now);
  };
}

export function lazyRequestLogReader(make: () => Promise<RequestLogReader>): RequestLogReader {
  let made: Promise<RequestLogReader> | null = null;
  return async (query) => {
    made ??= make().catch((err) => {
      made = null;
      throw err;
    });
    return (await made)(query);
  };
}
