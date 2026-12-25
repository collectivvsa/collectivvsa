// Decides how the operator console's request log may show each call: one by one with its exact time, or
// only as a count per hour. A call carrying a member's access token, on any route, is only counted unless
// the server failed it.
import type { FastifyRequest } from 'fastify';

export type RequestLogKind = 'exact' | 'operator' | 'hourly';

// The calls listed one by one: the policies, opening Create, the public group lookup and the join
// puzzle, the health checks, the crawler rules, and starting to join or to create a group.
export const EXACT_ROUTES: ReadonlySet<string> = new Set([
  'GET /policy',
  'GET /auth/sso/availability',
  'GET /auth/sso/workplace-providers',
  'GET /initiatives/:id',
  'GET /initiatives/:id/join-puzzle',
  'POST /initiatives/:id/join-preview',
  'POST /initiatives/:id/join-puzzle',
  'GET /healthz',
  'GET /livez',
  'GET /readyz',
  'GET /robots.txt',
  'POST /auth/email/start',
  'POST /auth/email/sent/start',
  'GET /auth/sso/start',
  'POST /auth/organizer/email/start',
  'POST /auth/organizer/email/sent/start',
  'POST /initiatives/draft',
]);

const countedHourly = new WeakSet<FastifyRequest>();

// A route marks a request whose call is listed one by one but which a member is making, so it is only
// counted.
export function countHourly(request: FastifyRequest): void {
  countedHourly.add(request);
}

function carriesToken(request: FastifyRequest): boolean {
  const header = request.headers.authorization;
  return typeof header === 'string' && header.trim() !== '';
}

export function requestLogKind(request: FastifyRequest, statusCode: number): RequestLogKind {
  if (statusCode >= 500) return 'exact';
  const route = request.routeOptions?.url;
  const path = route === undefined || route === '*' ? request.url.split('?')[0]! : route;
  const token = carriesToken(request);
  if (path === '/admin' || path.startsWith('/admin/')) {
    return route !== undefined || token ? 'operator' : 'exact';
  }
  if (token) return 'hourly';
  if (route === undefined) return 'exact';
  if (EXACT_ROUTES.has(`${request.method} ${route}`) && !countedHourly.has(request)) return 'exact';
  return 'hourly';
}
