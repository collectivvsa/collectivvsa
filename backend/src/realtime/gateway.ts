// The realtime socket. A connection needs a valid access token for an account that is not revoked, is
// limited to ten at once per account on each web server, and closes when its token expires.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import { verifyAccessToken, type SubjectRole } from '../auth/jwt.js';
import { isSubjectRevoked } from '../auth/tokenRevocation.js';
import { isLead } from '../auth/lead.js';
import { isVerifiedMember } from '../auth/verified.js';

export const MAX_SOCKETS_PER_SUBJECT = 10;
const socketCountBySubject = new Map<string, number>();

const WS_TOKEN_PROTOCOL = 'cva-access-token';

// The access token is read from the subprotocol the browser offers, or from a token query value.
function tokenFromHandshake(request: { headers: Record<string, unknown>; url: string }): string | null {
  const proto = request.headers['sec-websocket-protocol'];
  const offered = (Array.isArray(proto) ? proto.join(',') : typeof proto === 'string' ? proto : '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const fromProtocol = offered.find((p) => p !== WS_TOKEN_PROTOCOL);
  if (fromProtocol) return fromProtocol;
  return new URL(request.url, 'http://internal').searchParams.get('token');
}

export async function registerRealtimeGateway(app: FastifyInstance, config: Config): Promise<void> {
  app.get('/ws', { websocket: true }, async (socket, request) => {
    const token = tokenFromHandshake(request);

    if (!token) {
      socket.close(4401, 'missing_token');
      return;
    }

    let initiativeId: string;
    let role: SubjectRole;
    let subjectId: string;
    let gen: number;
    let exp: number;
    try {
      ({ initiativeId, role, subjectId, gen, exp } = await verifyAccessToken(config.jwtSigningSecret!, token));
    } catch {
      socket.close(4401, 'invalid_token');
      return;
    }

    // A revoked account is refused, and so is any connection whose revocation state cannot be read.
    let revoked: boolean;
    try {
      revoked = await isSubjectRevoked(app.redis, { subjectId, role, gen }, app.db);
    } catch {
      socket.close(4401, 'revocation_unavailable');
      return;
    }
    if (revoked) {
      socket.close(4401, 'revoked');
      return;
    }

    const current = socketCountBySubject.get(subjectId) ?? 0;
    if (current >= MAX_SOCKETS_PER_SUBJECT) {
      socket.close(4429, 'too_many_connections');
      return;
    }
    socketCountBySubject.set(subjectId, current + 1);

    const msUntilExpiry = exp * 1000 - Date.now();
    const expiryTimer = setTimeout(() => {
      socket.close(4401, 'token_expired');
    }, Math.max(0, msUntilExpiry));

    let released = false;
    const releaseSlot = (): void => {
      if (released) return;
      released = true;
      clearTimeout(expiryTimer);
      const remaining = (socketCountBySubject.get(subjectId) ?? 1) - 1;
      if (remaining <= 0) {
        socketCountBySubject.delete(subjectId);
      } else {
        socketCountBySubject.set(subjectId, remaining);
      }
    };

    socket.on('close', () => {
      releaseSlot();
      app.realtimeHub.removeClient(initiativeId, socket, subjectId).catch((err: unknown) => {
        app.log.error({ err }, 'failed to remove realtime client');
      });
    });

    // Whether the member is one of the organizers, or verified in person, is read here once, and a failed
    // lookup refuses the connection. Closing the socket is what brings it up to date.
    let lead: boolean;
    let verified = false;
    try {
      lead = await isLead(app.db, { role, initiativeId, subjectId, gen }, initiativeId);
      if (!lead && role === 'participant') {
        verified = await isVerifiedMember(app.db, app.keyManager, initiativeId, subjectId);
      }
    } catch {
      socket.close(4401, 'authority_unavailable');
      releaseSlot();
      return;
    }

    try {
      await app.realtimeHub.addClient(initiativeId, socket, { role, lead, verified, gen }, subjectId);
    } catch (err) {
      app.log.error({ err }, 'failed to register realtime client');
      socket.close(1011, 'subscribe_failed');
      releaseSlot();
      return;
    }

    if (socket.readyState !== socket.OPEN) {
      await app.realtimeHub.removeClient(initiativeId, socket, subjectId).catch((err: unknown) => {
        app.log.error({ err }, 'failed to remove realtime client');
      });
    }
  });
}
