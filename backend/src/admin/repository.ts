// The operator console's account data: operator, approver and labor organizer accounts, failed
// sign-in counts, the access log, and each account's profile.
import type { Pool } from 'pg';
import { adminAvatarRef } from './avatarRef.js';

export type AdminRole = 'operator' | 'approver' | 'professional';

export function toAdminRole(stored: string | null | undefined): AdminRole {
  return stored === 'approver' || stored === 'professional' ? stored : 'operator';
}

export interface AdminAccountRow {
  id: string;
  username: string;
  password_hash: string;
  totp_secret_enc: Buffer;
  failed_attempts: number;
  locked_until: Date | null;
  revoked_at: Date | null;
  credential_generation: number;
}

export async function findAdminByUsername(pool: Pool, username: string): Promise<AdminAccountRow | null> {
  const { rows } = await pool.query<AdminAccountRow>(
    `select id, username, password_hash, totp_secret_enc, failed_attempts, locked_until, revoked_at, credential_generation
     from admin_accounts where username = $1`,
    [username],
  );
  return rows[0] ?? null;
}

// Sets or clears the date an account's access was withdrawn. The account row is kept, so the access
// log still names it.
export async function setAdminRevoked(pool: Pool, username: string, revoked: boolean): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(
    `update admin_accounts set revoked_at = ${revoked ? 'now()' : 'null'} where username = $1 returning id`,
    [username],
  );
  return rows[0]?.id ?? null;
}

export interface AdminStanding {
  revoked: boolean;
  role: string | undefined;
  temporaryCredentials: boolean;
  credentialGeneration: number;
}

// Whether an account is withdrawn, its role, and whether its password and authenticator secret are its holder's own,
// read from the database. A missing account counts as withdrawn.
export async function adminStanding(
  db: Pool | { query: Pool['query'] },
  adminId: string,
): Promise<AdminStanding> {
  const { rows } = await db.query<{ revoked_at: Date | null; role: string; credentials_own_at: Date | null; credential_generation: number }>(
    'select revoked_at, role, credentials_own_at, credential_generation from admin_accounts where id = $1',
    [adminId],
  );
  const row = rows[0];
  if (!row) return { revoked: true, role: undefined, temporaryCredentials: true, credentialGeneration: 0 };
  return {
    revoked: row.revoked_at !== null,
    role: row.role,
    temporaryCredentials: row.credentials_own_at === null,
    credentialGeneration: row.credential_generation,
  };
}

// Counts failed sign-ins and sets a lock time once the count reaches the limit. After a lock has
// passed, counting starts again from one.
export async function recordFailedLogin(
  pool: Pool,
  adminId: string,
  lockThreshold: number,
  lockMs: number,
): Promise<void> {
  await pool.query(
    `update admin_accounts
        set failed_attempts = next.count,
            locked_until = case
              when next.count >= $2 then now() + make_interval(secs => $3)
              when admin_accounts.locked_until is not null and admin_accounts.locked_until <= now() then null
              else admin_accounts.locked_until
            end
       from (
         select case
                  when a.locked_until is not null and a.locked_until <= now() then 1
                  else a.failed_attempts + 1
                end as count
           from admin_accounts a
          where a.id = $1
       ) as next
      where admin_accounts.id = $1`,
    [adminId, lockThreshold, Math.floor(lockMs / 1000)],
  );
}

export async function recordSuccessfulLogin(pool: Pool, adminId: string): Promise<void> {
  await pool.query(
    `update admin_accounts set failed_attempts = 0, locked_until = null, last_login_at = now() where id = $1`,
    [adminId],
  );
}

// Logs one operator request: the operator, the route pattern and the response status.
export async function logAdminAccess(pool: Pool, adminId: string, route: string, status: number): Promise<void> {
  await pool.query(`insert into admin_access_log (admin_id, route, status) values ($1, $2, $3)`, [
    adminId,
    route,
    status,
  ]);
}

// A profile holds the support name, avatar and emblem colour members see on replies, and a real name
// and contact email shown only inside the operator console.
export interface AdminProfile {
  username: string;
  supportDisplayName: string | null;
  supportAvatar: string | null;
  realName: string | null;
  contactEmail: string | null;
  supportEmblemColor: string | null;
}

export async function getAdminProfile(pool: Pool, adminId: string): Promise<AdminProfile | null> {
  const { rows } = await pool.query<{
    username: string;
    support_display_name: string | null;
    support_avatar: string | null;
    support_emblem_color: string | null;
    real_name: string | null;
    contact_email: string | null;
  }>(
    'select username, support_display_name, support_avatar, support_emblem_color, real_name, contact_email from admin_accounts where id = $1',
    [adminId],
  );
  const row = rows[0];
  if (!row) return null;
  const supportAvatar = adminAvatarRef(row.support_avatar, adminId);
  return {
    username: row.username,
    supportDisplayName: row.support_display_name,
    supportAvatar,
    supportEmblemColor: row.support_emblem_color,
    realName: row.real_name,
    contactEmail: row.contact_email,
  };
}

export interface TeamMember {
  adminId: string;
  displayName: string;
  avatar: string | null;
  emblemColor: string | null;
  realName: string | null;
  contactEmail: string | null;
  revoked: boolean;
  role: AdminRole;
}

// Every account for the Team tab, with support name, avatar, role, real name and contact email.
export async function listTeamMembers(pool: Pool): Promise<TeamMember[]> {
  const { rows } = await pool.query<{
    id: string;
    username: string;
    support_display_name: string | null;
    support_avatar: string | null;
    support_emblem_color: string | null;
    real_name: string | null;
    contact_email: string | null;
    revoked_at: Date | null;
    role: string;
  }>(
    `select id, username, support_display_name, support_avatar, support_emblem_color,
            real_name, contact_email, revoked_at, role
     from admin_accounts
     order by coalesce(support_display_name, username) asc, username asc`,
  );
  return rows.map((r) => ({
    adminId: r.id,
    displayName: r.support_display_name ?? r.username,
    avatar: adminAvatarRef(r.support_avatar, r.id),
    emblemColor: r.support_emblem_color,
    realName: r.real_name,
    contactEmail: r.contact_email,
    revoked: r.revoked_at !== null,
    role: toAdminRole(r.role),
  }));
}

// An operator's uploaded avatar tile, stored by their account ID. Anyone may fetch it by that ID.
export async function storeSupportAvatarImage(pool: Pool, adminId: string, mimeType: string, bytes: Buffer): Promise<void> {
  await pool.query(
    `insert into admin_support_avatars (admin_id, mime_type, bytes, updated_at)
     values ($1, $2, $3, now())
     on conflict (admin_id) do update set mime_type = excluded.mime_type, bytes = excluded.bytes, updated_at = now()`,
    [adminId, mimeType, bytes],
  );
}

export async function getSupportAvatarImage(pool: Pool, adminId: string): Promise<{ mimeType: string; bytes: Buffer } | null> {
  const { rows } = await pool.query<{ mime_type: string; bytes: Buffer }>(
    'select mime_type, bytes from admin_support_avatars where admin_id = $1',
    [adminId],
  );
  const row = rows[0];
  return row ? { mimeType: row.mime_type, bytes: row.bytes } : null;
}

export async function updateAdminProfile(
  pool: Pool,
  adminId: string,
  profile: Partial<{
    supportDisplayName: string | null;
    supportAvatar: string | null;
    supportEmblemColor: string | null;
    realName: string | null;
    contactEmail: string | null;
  }>,
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [adminId];
  const setCol = (col: string, val: string | null) => {
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  };
  if ('supportDisplayName' in profile) setCol('support_display_name', profile.supportDisplayName ?? null);
  if ('supportAvatar' in profile) setCol('support_avatar', profile.supportAvatar ?? null);
  if ('supportEmblemColor' in profile) setCol('support_emblem_color', profile.supportEmblemColor ?? null);
  if ('realName' in profile) setCol('real_name', profile.realName ?? null);
  if ('contactEmail' in profile) setCol('contact_email', profile.contactEmail ?? null);
  if (sets.length === 0) return;
  await pool.query(`update admin_accounts set ${sets.join(', ')} where id = $1`, params);
}

export interface NewAdminAccount {
  username: string;
  passwordHash: string;
  totpSecretEnc: Buffer;
  role?: AdminRole;
}

// Creates an account as an operator, or directly as an approver or a labor organizer.
export async function insertAdminAccount(pool: Pool, account: NewAdminAccount): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    `insert into admin_accounts (username, password_hash, totp_secret_enc, role)
     values ($1, $2, $3, $4) returning id`,
    [account.username, account.passwordHash, account.totpSecretEnc, account.role ?? 'operator'],
  );
  const row = rows[0];
  if (!row) {
    throw new Error('Failed to insert admin account');
  }
  return row.id;
}
