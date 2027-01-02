// Member sign-in, refresh and sign-out. The browser sends a hash of the username and a value derived from
// the password, never the typed name or the password.
import type { FastifyInstance } from 'fastify';
import type { Config } from '../config.js';
import {
  clearSpentRecoveryCode,
  findParticipantCredentialByUsername,
  findPasswordlessFormerOrganizerByUsername,
} from '../participants/repository.js';
import { completeReturnInside, findReturnForLogin, ReturnNoLongerValidError } from './organizerReturn.js';
import {
  CredentialChangedDuringLoginError,
  issueProvedSession,
  revokeRefreshToken,
  revokeReplacedSession,
  rotateRefreshToken,
  unlockOf,
} from './session.js';
import { verifyPasswordOrDummy } from './passwordVerify.js';
import {
  clearParticipantRefreshCookie,
  PARTICIPANT_REFRESH_COOKIE,
  setParticipantRefreshCookie,
} from './cookies.js';
import { byIp, rateLimit } from '../lib/rateLimitHook.js';
import { hashClientIp, hashRateLimitUsername } from '../lib/hashClientIp.js';
import { LOGIN_ACCOUNT_LIMITS, LOGIN_IP_VOLUME_LIMITS } from '../lib/rateLimits.js';
import { passwordSaltFor, SIGN_IN_PATTERN } from './e2eeCredential.js';
import { nameKeyFrom, nameKeyText, USERNAME_HASH_PATTERN } from '../participants/username.js';
import { hasSecondHalf, ownSecondHalf, readsNewerForms } from '../secondKeys/repository.js';

const loginSchema = {
  body: {
    type: 'object',
    required: ['initiativeId'],
    additionalProperties: false,
    properties: {
      initiativeId: { type: 'string', minLength: 1, maxLength: 32 },
      username: { type: 'string', minLength: 1, maxLength: 32 },
      usernameHash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
      signIn: { type: 'string', pattern: SIGN_IN_PATTERN },
    },
  },
} as const;

interface LoginBody {
  initiativeId: string;
  username?: string;
  usernameHash?: string;
  signIn?: string;
}

const preloginSchema = {
  body: {
    type: 'object',
    required: ['initiativeId', 'usernameHash'],
    additionalProperties: false,
    properties: {
      initiativeId: { type: 'string', minLength: 1, maxLength: 32 },
      usernameHash: { type: 'string', pattern: USERNAME_HASH_PATTERN },
    },
  },
} as const;

// Ten wrong sign-ins for one account from one IP within 15 minutes lock that IP out of that account. The
// lockout key holds keyed hashes of the name and the IP, never either in the clear.
const PARTICIPANT_LOGIN_LOCK_THRESHOLD = 10;
const PARTICIPANT_LOGIN_LOCK_WINDOW_S = 15 * 60;
const participantLoginFailKey = (initiativeId: string, username: string, ip: string): string =>
  `login-fail:participant:${initiativeId}:${hashRateLimitUsername(username)}:${ip}`;

export async function registerParticipantAuthRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const loginRateLimit = rateLimit(app.redis, [
    {
      keyPrefix: 'participant-login:account',
      limits: LOGIN_ACCOUNT_LIMITS,
      identify: (request) => {
        const body = request.body as LoginBody | undefined;
        const name = body?.usernameHash ?? body?.username;
        if (!body?.initiativeId || !name) return null;
        return `${body.initiativeId}:${hashRateLimitUsername(name)}:${hashClientIp(request.ip)}`;
      },
    },
    { keyPrefix: 'participant-login:ip', limits: LOGIN_IP_VOLUME_LIMITS, identify: byIp },
  ]);
  const preloginRateLimit = rateLimit(app.redis, [
    {
      keyPrefix: 'participant-prelogin:account',
      limits: LOGIN_ACCOUNT_LIMITS,
      identify: (request) => {
        const body = request.body as { initiativeId?: string; usernameHash?: string } | undefined;
        if (!body?.initiativeId || !body?.usernameHash) return null;
        return `${body.initiativeId}:${hashRateLimitUsername(body.usernameHash)}:${hashClientIp(request.ip)}`;
      },
    },
    { keyPrefix: 'participant-prelogin:ip', limits: LOGIN_IP_VOLUME_LIMITS, identify: byIp },
  ]);

  // Answers the password salt for a group and a username hash. With no account, or one never moved over to
  // browser-made credentials, it answers the keyed salt an account under that name would be given.
  app.post<{ Body: { initiativeId: string; usernameHash: string } }>(
    '/auth/participant/prelogin',
    { schema: preloginSchema, preHandler: preloginRateLimit },
    async (request) => {
      const { initiativeId, usernameHash } = request.body;
      const credential = await findParticipantCredentialByUsername(app.db, initiativeId, { usernameHash }, app.keyManager);
      return {
        salt: credential?.passwordSalt ?? passwordSaltFor(config, initiativeId, usernameHash),
      };
    },
  );

  // Sign-in. A wrong name, a wrong password and a returning former organizer each run one argon2 check.
  // Once a return's wait is over, that person's first sign-in moves their chosen password onto their row.
  app.post<{ Body: LoginBody }>(
    '/auth/participant/login',
    { schema: loginSchema, preHandler: loginRateLimit },
    async (request, reply) => {
      const { initiativeId, signIn } = request.body;
      if (signIn === undefined) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const nameKey = nameKeyFrom(request.body);
      if (!nameKey) {
        reply.code(400);
        return { error: 'invalid_request' };
      }
      const username = nameKeyText(nameKey);

      const failKey = participantLoginFailKey(initiativeId, username, hashClientIp(request.ip));
      const failures = Number((await app.redis.get(failKey)) ?? 0);
      if (failures >= PARTICIPANT_LOGIN_LOCK_THRESHOLD) {
        reply.code(429);
        return { error: 'too_many_attempts' };
      }

      const credential = await findParticipantCredentialByUsername(app.db, initiativeId, nameKey, app.keyManager);
      const returningId = credential
        ? null
        : await findPasswordlessFormerOrganizerByUsername(app.db, initiativeId, nameKey, app.keyManager);
      const returning = returningId ? await findReturnForLogin(app.db, returningId, app.keyManager) : null;
      const converted = credential?.passwordSalt != null;
      const checkedHash = credential
        ? converted ? credential.passwordHash : null
        : returning && returning.pendingSalt !== null ? returning.passwordHash : null;
      const isMatch = await verifyPasswordOrDummy(checkedHash, signIn);
      if ((!credential && !returning) || !isMatch) {
        const n = await app.redis.incr(failKey);
        if (n === 1) {
          await app.redis.expire(failKey, PARTICIPANT_LOGIN_LOCK_WINDOW_S);
        }
        reply.code(401);
        return { error: 'invalid_credentials' };
      }

      await app.redis.del(failKey);

      if (returning && !returning.eligible) {
        reply.code(403);
        return { error: 'return_pending', eligibleAt: returning.eligibleAt.toISOString() };
      }
      if (returning && returning.held) {
        reply.code(403);
        return { error: 'return_on_hold' };
      }
      const subject = credential
        ? { id: credential.id, generation: credential.authGeneration }
        : { id: returningId!, generation: returning!.authGeneration };

      if (!readsNewerForms(request) && (await hasSecondHalf(app.db, subject.id))) {
        reply.code(409);
        return { error: 'update_required' };
      }

      let session;
      try {
        session = await issueProvedSession(
          app.db,
          config,
          {
            initiativeId,
            role: 'participant',
            subjectId: subject.id,
            provedGeneration: subject.generation,
          },
          async (client) => {
            if (!credential) return completeReturnInside(client, returningId!, returning!.returnId, returning!.authGeneration);
            await clearSpentRecoveryCode(client, credential.id, credential.authGeneration);
          },
        );
      } catch (err) {
        if (err instanceof CredentialChangedDuringLoginError || err instanceof ReturnNoLongerValidError) {
          reply.code(401);
          return { error: 'invalid_credentials' };
        }
        throw err;
      }
      await revokeReplacedSession(app.db, request.cookies[PARTICIPANT_REFRESH_COOKIE], { role: 'participant', subjectId: subject.id });
      setParticipantRefreshCookie(reply, config, session.refreshToken, session.refreshExpiresAt);

      const keys = credential?.publicKey && credential.privateKeyByPassword
        ? { publicKey: credential.publicKey, privateKeyByPassword: credential.privateKeyByPassword }
        : returning?.publicKey && returning.pendingKey
          ? { publicKey: returning.publicKey, privateKeyByPassword: returning.pendingKey }
          : null;
      const second = keys ? await ownSecondHalf(app.db, subject.id, 'password') : null;
      return { accessToken: session.accessToken, ...unlockOf(session), ...(keys ? { keys: { ...keys, ...(second ? { second } : {}) } } : {}) };
    },
  );

  app.post('/auth/participant/refresh', async (request, reply) => {
    const presented = request.cookies[PARTICIPANT_REFRESH_COOKIE];
    if (!presented) {
      reply.code(401);
      return { error: 'missing_refresh_token' };
    }

    try {
      const rotated = await rotateRefreshToken(app.db, config, presented, 'participant');
      if (rotated.role !== 'participant') {
        clearParticipantRefreshCookie(reply, config);
        reply.code(401);
        return { error: 'invalid_refresh_token' };
      }
      if (!readsNewerForms(request) && (await hasSecondHalf(app.db, rotated.subjectId))) {
        await revokeRefreshToken(app.db, rotated.refreshToken);
        clearParticipantRefreshCookie(reply, config);
        reply.code(401);
        return { error: 'invalid_refresh_token' };
      }

      setParticipantRefreshCookie(reply, config, rotated.refreshToken, rotated.refreshExpiresAt);
      return { accessToken: rotated.accessToken, ...unlockOf(rotated) };
    } catch (err) {
      app.log.warn({ err }, 'participant refresh failed');
      clearParticipantRefreshCookie(reply, config);
      reply.code(401);
      return { error: 'invalid_refresh_token' };
    }
  });

  // Sign-out ends the account's sessions and always clears the cookie, even when the revoke fails, which
  // it then reports.
  app.post('/auth/participant/logout', async (request, reply) => {
    const presented = request.cookies[PARTICIPANT_REFRESH_COOKIE];
    let revoked = true;
    if (presented) {
      try {
        await revokeRefreshToken(app.db, presented);
      } catch {
        revoked = false;
      }
    }
    clearParticipantRefreshCookie(reply, config);
    reply.code(revoked ? 204 : 503);
    return revoked ? undefined : { error: 'revoke_failed' };
  });
}
