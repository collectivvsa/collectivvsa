import type { FastifyRequest } from 'fastify';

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
