// Operator console sessions: a refresh token of 32 random bytes, stored only as a SHA-256 hash and valid
// for at most 30 days, and 15-minute access tokens. Each refresh replaces the refresh token.
import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { AdminConfig } from '../config.js';
import { signAdminAccessToken } from './jwt.js';
import { adminStanding } from './repository.js';

type Db = Pool | PoolClient;

const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const ADMIN_REFRESH_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

const REFRESH_ROTATION_LOCK_NS = 991_002;

export interface IssuedAdminSession {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

export interface RotatedAdminSession extends IssuedAdminSession {
  adminId: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function lockAdminSessions(client: PoolClient, adminId: string): Promise<void> {
  await client.query(`select pg_advisory_xact_lock(${REFRESH_ROTATION_LOCK_NS}, hashtext($1))`, [`admin:${adminId}`]);
}

// A sign-in starts a session only if the account still has the password and authenticator secret it proved.
export async function issueProvedAdminSession(
  pool: Pool,
  admin: AdminConfig,
  adminId: string,
  provedGeneration: number,
): Promise<IssuedAdminSession | null> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockAdminSessions(client, adminId);
    const standing = await adminStanding(client, adminId);
    if (standing.revoked || standing.credentialGeneration !== provedGeneration) {
      await client.query('rollback');
      return null;
    }
    const issued = await issueAdminSession(client, admin, adminId, provedGeneration);
    await client.query('commit');
    return issued;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function issueAdminSession(
  db: Db,
  admin: AdminConfig,
  adminId: string,
  credentialGeneration = 0,
): Promise<IssuedAdminSession> {
  const refreshToken = generateRefreshToken();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
  const [accessToken] = await Promise.all([
    signAdminAccessToken(admin.jwtSigningSecret, adminId, credentialGeneration),
    db.query(
      `insert into admin_refresh_tokens (admin_id, token_hash, expires_at, credential_generation) values ($1, $2, $3, $4)`,
      [adminId, hashToken(refreshToken), expiresAt, credentialGeneration],
    ),
  ]);
  return { accessToken, refreshToken, refreshExpiresAt: expiresAt };
}

// A refresh token presented after it was replaced or revoked while still valid signs that operator out
// everywhere. One unused for more than 30 minutes, or from before the account's password or authenticator secret
// was replaced, is ended, and presented again it is only expired. A withdrawn account loses every session.
export async function rotateAdminRefreshToken(
  pool: Pool,
  admin: AdminConfig,
  presentedToken: string,
): Promise<RotatedAdminSession> {
  const tokenHash = hashToken(presentedToken);

  const client = await pool.connect();
  try {
    await client.query('begin');
    const pre = await client.query<{ admin_id: string }>(
      'select admin_id from admin_refresh_tokens where token_hash = $1',
      [tokenHash],
    );
    if (!pre.rows[0]) {
      await client.query('rollback');
      throw new Error('Unknown admin refresh token');
    }
    await lockAdminSessions(client, pre.rows[0].admin_id);
    const { rows } = await client.query<{
      id: string;
      admin_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      created_at: Date;
      credential_generation: number;
    }>(
      `select id, admin_id, expires_at, revoked_at, created_at, credential_generation from admin_refresh_tokens where token_hash = $1
       for update`,
      [tokenHash],
    );
    const row = rows[0];

    if (!row) {
      await client.query('rollback');
      throw new Error('Unknown admin refresh token');
    }
    if (row.revoked_at) {
      if (row.expires_at.getTime() <= row.revoked_at.getTime()) {
        await client.query('rollback');
        throw new Error('Admin refresh token expired');
      }
      await revokeAllForAdmin(client, row.admin_id);
      await client.query('commit');
      throw new Error('Admin refresh token reuse detected -- all sessions revoked');
    }
    if (row.expires_at.getTime() <= Date.now()) {
      await client.query('rollback');
      throw new Error('Admin refresh token expired');
    }

    const idleMs = Date.now() - row.created_at.getTime();
    if (idleMs > ADMIN_REFRESH_IDLE_TIMEOUT_MS) {
      await client.query(
        'update admin_refresh_tokens set revoked_at = now(), expires_at = now() where id = $1 and revoked_at is null',
        [row.id],
      );
      await client.query('commit');
      throw new Error('Admin refresh token idle-expired');
    }

    const standing = await adminStanding(client, row.admin_id);
    if (standing.revoked) {
      await revokeAllForAdmin(client, row.admin_id);
      await client.query('commit');
      throw new Error('Admin account revoked');
    }
    if (row.credential_generation !== standing.credentialGeneration) {
      await client.query('update admin_refresh_tokens set revoked_at = now(), expires_at = now() where id = $1', [row.id]);
      await client.query('commit');
      throw new Error('Admin credentials changed since this session began');
    }

    await client.query('update admin_refresh_tokens set revoked_at = now() where id = $1', [row.id]);
    const issued = await issueAdminSession(client, admin, row.admin_id, row.credential_generation);
    await client.query('commit');
    return { ...issued, adminId: row.admin_id };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function revokeAdminSession(db: Db, tokenId: string): Promise<void> {
  await db.query(
    'update admin_refresh_tokens set revoked_at = now() where id = $1 and revoked_at is null',
    [tokenId],
  );
}

export async function revokeAllForAdmin(db: Db, adminId: string): Promise<void> {
  await db.query(
    'update admin_refresh_tokens set revoked_at = now() where admin_id = $1 and revoked_at is null',
    [adminId],
  );
}

export async function endAllForAdmin(db: Db, adminId: string): Promise<void> {
  await db.query('update admin_refresh_tokens set revoked_at = now(), expires_at = now() where admin_id = $1 and revoked_at is null', [adminId]);
}

// Signing out revokes every session of that operator, on every device.
export async function revokeAdminRefreshToken(pool: Pool, presentedToken: string): Promise<void> {
  const tokenHash = hashToken(presentedToken);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const pre = await client.query<{ admin_id: string }>(
      'select admin_id from admin_refresh_tokens where token_hash = $1',
      [tokenHash],
    );
    if (!pre.rows[0]) {
      await client.query('rollback');
      return;
    }
    await lockAdminSessions(client, pre.rows[0].admin_id);
    await revokeAllForAdmin(client, pre.rows[0].admin_id);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
