// Checks a console account's access token on each console route, then reads from the database that the account is not
// withdrawn, that its password and authenticator secret are the ones the token was started with, and that its role may reach the
// route. If that cannot be read, it refuses. An account on temporary ones reaches only the screen that replaces them.
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AdminConfig } from '../config.js';
import { verifyAdminAccessToken } from './jwt.js';
import { adminStanding, type AdminStanding } from './repository.js';
import { adminRoleRefused, openOnTemporaryCredentials } from './roleGate.js';

const BEARER_PREFIX = 'Bearer ';

export function requireAdmin(admin: AdminConfig) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const header = request.headers.authorization;
    if (!header?.startsWith(BEARER_PREFIX)) {
      reply.code(401).send({ error: 'missing_access_token' });
      return;
    }
    let claims;
    try {
      claims = await verifyAdminAccessToken(admin.jwtSigningSecret, header.slice(BEARER_PREFIX.length));
    } catch {
      reply.code(401).send({ error: 'invalid_access_token' });
      return;
    }
    const adminDb = request.server.adminDb;
    let standing: AdminStanding;
    try {
      if (!adminDb) throw new Error('operator database pool is not configured');
      standing = await adminStanding(adminDb, claims.adminId);
    } catch {
      reply.code(503).send({ error: 'revocation_check_unavailable' });
      return;
    }
    if (standing.revoked) {
      reply.code(401).send({ error: 'invalid_access_token' });
      return;
    }
    if (claims.credentialGeneration !== standing.credentialGeneration) {
      reply.code(401).send({ error: 'invalid_access_token' });
      return;
    }
    if (adminRoleRefused(standing.role, request.method, request.routeOptions?.url)) {
      reply.code(403).send({ error: 'operator_route_forbidden' });
      return;
    }
    if (standing.temporaryCredentials && !openOnTemporaryCredentials(request.method, request.routeOptions?.url)) {
      reply.code(403).send({ error: 'own_credentials_required' });
      return;
    }
    request.admin = claims;
  };
}
