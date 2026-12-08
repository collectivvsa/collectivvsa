// What a request's log line holds: the method, the host name and the matched route pattern, so a group or
// post ID in the address is not logged. A request no route matched logs its path without the query
// string. The client's IP address, the headers and the body are not part of it.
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
