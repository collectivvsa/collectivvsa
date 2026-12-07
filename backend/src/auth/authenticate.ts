import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { verifyAccessToken } from './jwt.js';
import { isSubjectRevoked } from './tokenRevocation.js';
import { touchLeadActivity, touchOrganizerActivity } from '../initiatives/repository.js';
import { policyAcceptanceOwed, policyGateApplies } from '../lib/policyAcceptanceGate.js';
import { countsAsLeadActivity } from '../lib/leadActivity.js';

const BEARER_PREFIX = 'Bearer ';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireAuth(config: Config) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const header = request.headers.authorization;
    if (!header?.startsWith(BEARER_PREFIX)) {
      reply.code(401).send({ error: 'missing_access_token' });
      return;
    }

    let claims;
    try {
      claims = await verifyAccessToken(config.jwtSigningSecret!, header.slice(BEARER_PREFIX.length));
    } catch {
      reply.code(401).send({ error: 'invalid_access_token' });
      return;
    }
    let revoked: boolean;
    try {
      revoked = await isSubjectRevoked(request.server.redis, claims, request.server.db);
    } catch {
      reply.code(503).send({ error: 'auth_unavailable' });
      return;
    }
    if (revoked) {
      reply.code(401).send({ error: 'invalid_access_token' });
      return;
    }
    request.auth = claims;

    if (!SAFE_METHODS.has(request.method) && countsAsLeadActivity(request.method, request.routeOptions?.url)) {
      try {
        if (claims.role === 'organizer') {
          await touchOrganizerActivity(request.server.db, claims.initiativeId);
        } else if (claims.role === 'participant') {
          await touchLeadActivity(request.server.db, claims.initiativeId, claims.subjectId);
        }
      } catch {
        reply.code(503).send({ error: 'activity_fence_unavailable' });
        return;
      }
    }

    if (policyGateApplies(request.method, request.routeOptions?.url, claims.role, request.body)) {
      let owed: boolean;
      try {
        owed = await policyAcceptanceOwed(
          { db: request.server.db, keyManager: request.server.keyManager, config },
          claims,
        );
      } catch {
        reply.code(503).send({ error: 'policy_gate_unavailable' });
        return;
      }
      if (owed) {
        reply.code(403).send({ error: 'policy_acceptance_required', currentVersion: config.policyVersion });
        return;
      }
    }
  };
}

export function optionalAuth(config: Config) {
  return async (request: FastifyRequest): Promise<void> => {
    const header = request.headers.authorization;
    if (!header?.startsWith(BEARER_PREFIX)) return;
    let claims;
    try {
      claims = await verifyAccessToken(config.jwtSigningSecret!, header.slice(BEARER_PREFIX.length));
    } catch {
      return;
    }
    try {
      if (await isSubjectRevoked(request.server.redis, claims, request.server.db)) return;
    } catch {
      return;
    }
    request.auth = claims;
  };
}
