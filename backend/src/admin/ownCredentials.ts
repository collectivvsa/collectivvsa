// Replaces a console account's password, authenticator secret or both, and ends every session it had. Used when
// the holder chooses their own, and when an account is given temporary ones again.
import type { Pool } from 'pg';
import { endAllForAdmin, lockAdminSessions } from './session.js';

export const CONSOLE_PASSWORD_MIN = 12;
export const CONSOLE_PASSWORD_MAX = 256;

export interface AdminCredentialRow {
  username: string;
  password_hash: string;
  totp_secret_enc: Buffer;
  credentials_own_at: Date | null;
  credential_generation: number;
}

export async function findAdminCredentials(pool: Pool, adminId: string): Promise<AdminCredentialRow | null> {
  const { rows } = await pool.query<AdminCredentialRow>(
    `select username, password_hash, totp_secret_enc, credentials_own_at, credential_generation
       from admin_accounts where id = $1 and revoked_at is null`,
    [adminId],
  );
  return rows[0] ?? null;
}

export interface NewCredentials {
  passwordHash?: string;
  totpSecretEnc?: Buffer;
}

// The change, the end of every session and the entry in the access log are one transaction.
export async function replaceAdminCredentials(
  pool: Pool,
  adminId: string,
  provedGeneration: number,
  next: NewCredentials,
  { own, loggedAs }: { own: boolean; loggedAs: string },
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await lockAdminSessions(client, adminId);
    const { rowCount } = await client.query(
      `update admin_accounts
          set password_hash = coalesce($3, password_hash),
              totp_secret_enc = coalesce($4, totp_secret_enc),
              totp_enrolled_at = case when $4::bytea is null then totp_enrolled_at else now() end,
              credentials_own_at = case when $5 then now() else null end,
              credential_generation = credential_generation + 1,
              failed_attempts = 0,
              locked_until = null
        where id = $1 and credential_generation = $2 and revoked_at is null`,
      [adminId, provedGeneration, next.passwordHash ?? null, next.totpSecretEnc ?? null, own],
    );
    if (rowCount !== 1) {
      await client.query('rollback');
      return false;
    }
    await endAllForAdmin(client, adminId);
    await client.query('insert into admin_access_log (admin_id, route, status) values ($1, $2, 200)', [adminId, loggedAs]);
    await client.query('commit');
    return true;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export const RESET_LOGGED_AS = 'create-admin --reset';

// Gives an account temporary values again, for someone who lost theirs. Their own stop working, and the console asks
// for new ones at the next sign-in.
export async function resetAdminCredentials(
  pool: Pool,
  username: string,
  temporary: Required<NewCredentials>,
): Promise<string | null> {
  const { rows } = await pool.query<{ id: string; credential_generation: number }>(
    'select id, credential_generation from admin_accounts where username = $1 and revoked_at is null',
    [username],
  );
  const row = rows[0];
  if (!row) return null;
  const done = await replaceAdminCredentials(pool, row.id, row.credential_generation, temporary, { own: false, loggedAs: RESET_LOGGED_AS });
  if (!done) throw new Error('The account changed while it was being reset. Run it again.');
  return row.id;
}
