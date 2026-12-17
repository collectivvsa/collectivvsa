// What a request's log line holds: the method, the host name and the matched route pattern, so a group or
// post ID in the address is not logged. A request no route matched logs its path without the query
// string. The client's IP address, the headers and the body are not part of it.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { requestLogKind, type RequestLogKind } from './requestLogKind.js';

export function serializeRequestForLog(request: FastifyRequest): {
  method: string;
  url: string;
  hostname: string;
} {
  return {
    method: request.method,
    url: request.routeOptions?.url ?? request.url.split('?')[0]!,
    hostname: request.hostname,
  };
}

// What a completed request's log line holds: the answer's status, the method, and the matched route
// pattern, or for an address no route matched, its path without the query string.
export function serializeReplyForLog(reply: Pick<FastifyReply, 'statusCode'> & Partial<Pick<FastifyReply, 'request'>>): {
  statusCode: number;
  method?: string;
  route?: string | null;
  path?: string;
} {
  const request: FastifyRequest | undefined = reply.request;
  if (!request) return { statusCode: reply.statusCode };
  const route = request.routeOptions?.url;
  return {
    statusCode: reply.statusCode,
    method: request.method,
    route: route ?? null,
    ...(route === undefined ? { path: request.url.split('?')[0]! } : {}),
  };
}

export const LOG_ENTRY_LABELS = 'logging.googleapis.com/labels';

// Labels each completed request's log entry with how the operator console's request log may show it: one
// by one, as an operator's call, or only counted per hour. The console reads through a log view that keeps
// only the first two.
export function labelRequestLog(object: Record<string, unknown>): Record<string, unknown> {
  const res = object.res as { statusCode?: unknown; request?: FastifyRequest } | null | undefined;
  if (!res || typeof res !== 'object' || typeof res.statusCode !== 'number' || !res.request?.method) return object;
  const kind: RequestLogKind = requestLogKind(res.request, res.statusCode);
  const existing = object[LOG_ENTRY_LABELS];
  return {
    ...object,
    [LOG_ENTRY_LABELS]: { ...(existing && typeof existing === 'object' ? existing : {}), request_log: kind },
  };
}
