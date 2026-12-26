// Where a console account chooses its own password and authenticator secret: once at the first sign-in, when nothing
// else is open, and later from Settings.
import type { FastifyInstance } from 'fastify';
import argon2 from 'argon2';
import type { Config } from '../config.js';
import { clearAdminRefreshCookie } from '../auth/cookies.js';
import { rateLimit } from '../lib/rateLimitHook.js';
import { CONSOLE_CREDENTIAL_LIMITS } from '../lib/rateLimits.js';
import { requireAdmin } from './authenticate.js';
import { CONSOLE_PASSWORD_MAX, CONSOLE_PASSWORD_MIN, findAdminCredentials, replaceAdminCredentials } from './ownCredentials.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from './totp.js';
import { decryptTotpSecret, encryptTotpSecret } from './totpSecret.js';

const PENDING_SECRET_SECONDS = 15 * 60;
const pendingSecretKey = (adminId: string): string => `admin-totp-pending:${adminId}`;
export const usedCodeKey = (adminId: string, code: string): string => `totp-used:${adminId}:${code}`;
export const USED_CODE_SECONDS = 90;

interface CredentialsBody {
  currentPassword: string;
  currentCode?: string;
  newPassword?: string;
  newCode?: string;
}

const code = { type: 'string', minLength: 6, maxLength: 6 } as const;
const password = { type: 'string', minLength: 1, maxLength: CONSOLE_PASSWORD_MAX } as const;
const credentialsSchema = {
  body: {
    type: 'object',
    required: ['currentPassword'],
    additionalProperties: false,
    properties: { currentPassword: password, currentCode: code, newPassword: password, newCode: code },
  },
} as const;

export async function registerCredentialRoutes(app: FastifyInstance, config: Config): Promise<void> {
  const admin = config.admin;
  const adminDb = app.adminDb;
  if (!admin || !adminDb) return;
  const authGate = requireAdmin(admin);
  const guessLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-credentials', limits: CONSOLE_CREDENTIAL_LIMITS, identify: (request) => request.admin?.adminId ?? null },
  ]);
  const secretLimit = rateLimit(app.redis, [
    { keyPrefix: 'admin-authenticator', limits: CONSOLE_CREDENTIAL_LIMITS, identify: (request) => request.admin?.adminId ?? null },
  ]);

  // Makes a new authenticator secret and shows it once. It replaces nothing until a code from it is typed back, and is
  // kept encrypted for 15 minutes.
  app.post('/admin/credentials/authenticator', { preHandler: [authGate, secretLimit] }, async (request, reply) => {
    const adminId = request.admin!.adminId;
    const account = await findAdminCredentials(adminDb, adminId);
    if (!account) {
      reply.code(403);
      return { error: 'current_credentials_invalid' };
    }
    const secret = generateTotpSecret();
    await app.redis.set(pendingSecretKey(adminId), encryptTotpSecret(admin.totpEncKey, secret).toString('base64'), 'EX', PENDING_SECRET_SECONDS);
    const day = new Date().toISOString().slice(0, 10);
    return { secret, otpauthUrl: otpauthUrl(secret, { account: `${account.username} ${day}`, issuer: 'CollectivvsA' }) };
  });

  // Replaces the password, the authenticator secret or both, and ends every session of the account, this one included.
  // It takes the current password and, once the account's own are in place, a current code. An account still on
  // temporary values must replace both at once.
  app.post<{ Body: CredentialsBody }>('/admin/credentials', { schema: credentialsSchema, preHandler: [authGate, guessLimit] }, async (request, reply) => {
    const adminId = request.admin!.adminId;
    const { currentPassword, currentCode, newPassword, newCode } = request.body;
    const refuse = (status: number, error: string) => {
      reply.code(status);
      return { error };
    };
    const account = await findAdminCredentials(adminDb, adminId);
    if (!account) return refuse(403, 'current_credentials_invalid');
    const temporary = account.credentials_own_at === null;
    if (temporary ? newPassword === undefined || newCode === undefined : newPassword === undefined && newCode === undefined) {
      return refuse(400, 'own_credentials_incomplete');
    }
    if (newPassword !== undefined && newPassword.length < CONSOLE_PASSWORD_MIN) return refuse(400, 'password_too_short');

    const passwordOk = await argon2.verify(account.password_hash, currentPassword).catch(() => false);
    let codeOk = temporary;
    if (!temporary && currentCode !== undefined) {
      try {
        codeOk = verifyTotp(decryptTotpSecret(admin.totpEncKey, account.totp_secret_enc), currentCode);
      } catch {
        codeOk = false;
      }
    }
    if (!passwordOk || !codeOk) return refuse(403, 'current_credentials_invalid');
    if (newPassword === currentPassword) return refuse(400, 'password_unchanged');

    let totpSecretEnc: Buffer | undefined;
    if (newCode !== undefined) {
      const pending = await app.redis.get(pendingSecretKey(adminId));
      if (!pending) return refuse(409, 'authenticator_expired');
      const blob = Buffer.from(pending, 'base64');
      if (!verifyTotp(decryptTotpSecret(admin.totpEncKey, blob), newCode)) return refuse(400, 'new_code_invalid');
      totpSecretEnc = blob;
    }
    if (!temporary && (await app.redis.set(usedCodeKey(adminId, currentCode!), '1', 'EX', USED_CODE_SECONDS, 'NX')) !== 'OK') {
      return refuse(403, 'current_credentials_invalid');
    }

    const passwordHash = newPassword === undefined ? undefined : await argon2.hash(newPassword);
    const changed = await replaceAdminCredentials(
      adminDb,
      adminId,
      account.credential_generation,
      { ...(passwordHash ? { passwordHash } : {}), ...(totpSecretEnc ? { totpSecretEnc } : {}) },
      { own: true, loggedAs: '/admin/credentials' },
    );
    if (!changed) return refuse(409, 'credentials_changed');
    if (newCode !== undefined) {
      await app.redis.del(pendingSecretKey(adminId));
      await app.redis.set(usedCodeKey(adminId, newCode), '1', 'EX', USED_CODE_SECONDS);
    }
    clearAdminRefreshCookie(reply, config);
    return { ok: true };
  });
}
