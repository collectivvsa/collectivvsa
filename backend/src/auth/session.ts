// Sessions. A sign-in gives a 15-minute access token and a refresh token that the database keeps only as a
// SHA-256 hash. Each use replaces the refresh token, one unused for 30 minutes is refused and revoked, and
// none lasts more than 30 days.
import { decodeOrganizingMeta, isVerifiedMeta } from '../noShortcuts/common.js';
import { createHash, randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Config } from '../config.js';
import { signAccessToken, type SubjectRole } from './jwt.js';

type Db = Pool | PoolClient;

const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

// The server refuses a session unused for 30 minutes, without relying on the browser. Each use writes a
// new row, so a row's creation time is the session's last use.
export const REFRESH_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export const REFRESH_ROTATION_LOCK_NS = 991_001;
const LOCK_NOT_AVAILABLE = '55P03';

// Each session also holds a random 32-byte unlock value, which opens the copy of the account's private key
// kept on that device. It moves to each new row and is erased from every revoked one.
export interface IssuedSession {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  unlockSecret: string | null;
}

export interface RotatedSession extends IssuedSession {
  subjectId: string;
  initiativeId: string;
  role: SubjectRole;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

async function insertRefreshToken(
  db: Db,
  params: { initiativeId: string; role: SubjectRole; subjectId: string },
  gen: number,
  unlockSecret: Buffer | null,
): Promise<{ refreshToken: string; expiresAt: Date }> {
  const refreshToken = generateRefreshToken();
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  await db.query(
    `insert into refresh_tokens (initiative_id, subject_type, subject_id, token_hash, expires_at, auth_generation, unlock_secret)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [params.initiativeId, params.role, params.subjectId, hashToken(refreshToken), expiresAt, gen, unlockSecret],
  );

  return { refreshToken, expiresAt };
}

async function currentAuthGeneration(db: Db, role: SubjectRole, subjectId: string): Promise<number> {
  const sql =
    role === 'organizer'
      ? 'select auth_generation from organizer_credentials where id = $1 and revoked_at is null'
      : 'select auth_generation from participants where id = $1';
  const { rows } = await db.query<{ auth_generation: number }>(sql, [subjectId]);
  const row = rows[0];
  if (!row) throw new SubjectGoneError(role);
  return row.auth_generation;
}

class SubjectGoneError extends Error {
  constructor(role: SubjectRole) {
    super(`Cannot issue a session for a ${role} that no longer exists`);
    this.name = 'SubjectGoneError';
  }
}

export class CredentialChangedDuringLoginError extends Error {
  constructor() {
    super('The credential changed between proof and session issuance');
    this.name = 'CredentialChangedDuringLoginError';
  }
}

// Issues a session. A sign-in states the credential generation it proved, and is refused if the credential
// has changed or been retired since.
export async function issueSession(
  db: Db,
  config: Config,
  params: {
    initiativeId: string;
    role: SubjectRole;
    subjectId: string;
    provedGeneration?: number;
    unlockSecret?: Buffer | null;
  },
): Promise<IssuedSession> {
  let gen: number;
  try {
    gen = await currentAuthGeneration(db, params.role, params.subjectId);
  } catch (err) {
    if (err instanceof SubjectGoneError && params.provedGeneration !== undefined) throw new CredentialChangedDuringLoginError();
    throw err;
  }
  if (params.provedGeneration !== undefined && params.provedGeneration !== gen) {
    throw new CredentialChangedDuringLoginError();
  }
  const unlockSecret = params.unlockSecret !== undefined ? params.unlockSecret : randomBytes(32);
  const [accessToken, { refreshToken, expiresAt }] = await Promise.all([
    signAccessToken(config.jwtSigningSecret!, {
      subjectId: params.subjectId,
      initiativeId: params.initiativeId,
      role: params.role,
      gen,
    }),
    insertRefreshToken(db, params, gen, unlockSecret),
  ]);

  return { accessToken, refreshToken, refreshExpiresAt: expiresAt, unlockSecret: unlockSecret ? unlockSecret.toString('base64url') : null };
}

// Uses a refresh token, under a per-account lock: the presented row is checked and replaced by a new one
// in one transaction. A token presented again after it was replaced is taken as theft, and every session
// of the account is revoked.
export async function rotateRefreshToken(
  pool: Pool,
  config: Config,
  presentedToken: string,
  expectedRole: SubjectRole,
): Promise<RotatedSession> {
  const tokenHash = hashToken(presentedToken);

  const client = await pool.connect();
  try {
    await client.query('begin');
    const pre = await client.query<{ subject_id: string }>(
      'select subject_id from refresh_tokens where token_hash = $1 and subject_type = $2',
      [tokenHash, expectedRole],
    );
    if (!pre.rows[0]) {
      await client.query('rollback');
      throw new Error('Unknown refresh token');
    }
    await client.query(`select pg_advisory_xact_lock(${REFRESH_ROTATION_LOCK_NS}, hashtext($1))`, [
      `${expectedRole}:${pre.rows[0].subject_id}`,
    ]);
    const { rows } = await client.query<{
      id: string;
      initiative_id: string;
      subject_type: SubjectRole;
      subject_id: string;
      expires_at: Date;
      revoked_at: Date | null;
      created_at: Date;
      auth_generation: number;
      unlock_secret: Buffer | null;
    }>(
      `select id, initiative_id, subject_type, subject_id, expires_at, revoked_at, created_at,
              auth_generation, unlock_secret
       from refresh_tokens where token_hash = $1 and subject_type = $2
       for update`,
      [tokenHash, expectedRole],
    );
    const row = rows[0];

    if (!row) {
      await client.query('rollback');
      throw new Error('Unknown refresh token');
    }

    if (row.revoked_at) {
      if (row.expires_at.getTime() <= row.revoked_at.getTime()) {
        await client.query('rollback');
        throw new Error('Refresh token expired');
      }
      await revokeAllForSubject(client, row.subject_type, row.subject_id);
      await client.query('commit');
      throw new Error('Refresh token reuse detected — all sessions for this subject revoked');
    }

    if (row.expires_at.getTime() <= Date.now()) {
      await client.query('rollback');
      throw new Error('Refresh token expired');
    }

    // A token unused for over 30 minutes is ended and refused, and presented again it is only expired. The
    // account stays signed in on its other devices.
    const idleMs = Date.now() - row.created_at.getTime();
    if (idleMs > REFRESH_IDLE_TIMEOUT_MS) {
      await client.query(
        'update refresh_tokens set revoked_at = now(), expires_at = now(), unlock_secret = null where id = $1 and revoked_at is null',
        [row.id],
      );
      await client.query('commit');
      throw new Error('Refresh token idle-expired');
    }

    // Also refused, with every session of the account revoked, when the member row is gone, when the
    // organizer credential was retired, or when the credential was replaced since this session began.
    if (row.subject_type === 'participant') {
      await client.query('savepoint seat_check');
      let seatExists: boolean;
      try {
        const seat = await client.query('select 1 from participants where id = $1 for share nowait', [row.subject_id]);
        seatExists = (seat.rowCount ?? 0) > 0;
      } catch (err) {
        await client.query('rollback to savepoint seat_check');
        if ((err as { code?: string }).code !== LOCK_NOT_AVAILABLE) throw err;
        await client.query('rollback');
        throw new Error('Refresh token subject is being erased');
      }
      await client.query('release savepoint seat_check');
      if (!seatExists) {
        await revokeAllForSubject(client, row.subject_type, row.subject_id);
        await client.query('commit');
        throw new Error('Refresh token subject no longer exists');
      }
    }

    if (row.subject_type === 'organizer') {
      const live = await client.query('select 1 from organizer_credentials where id = $1 and revoked_at is null', [row.subject_id]);
      if ((live.rowCount ?? 0) === 0) {
        await revokeAllForSubject(client, row.subject_type, row.subject_id);
        await client.query('commit');
        throw new Error('Refresh token belongs to a retired organizer credential — all sessions revoked');
      }
    }

    const currentGen = await currentAuthGeneration(client, row.subject_type, row.subject_id);
    if (row.auth_generation !== currentGen) {
      await revokeAllForSubject(client, row.subject_type, row.subject_id);
      await client.query('commit');
      throw new Error('Refresh token belongs to a superseded credential — all sessions revoked');
    }

    await client.query('update refresh_tokens set revoked_at = now(), unlock_secret = null where id = $1', [row.id]);
    const issued = await issueSession(client, config, {
      initiativeId: row.initiative_id,
      role: row.subject_type,
      subjectId: row.subject_id,
      unlockSecret: row.unlock_secret,
    });
    await client.query('commit');
    return { ...issued, subjectId: row.subject_id, initiativeId: row.initiative_id, role: row.subject_type };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export interface SubjectAuthority {
  gen: number;
  lead: boolean;
  verified: boolean;
}

// For re-checking live connections: each account's current generation, whether it holds organizing
// authority, and when asked, whether it is verified in person. An account missing from the answer was
// deleted or retired.
export async function currentSubjectAuthority(
  db: Db,
  subjects: Array<{ subjectId: string; role: SubjectRole }>,
  verified?: { km: { unwrapDek(dekRef: string, enc: Buffer): Promise<string> } },
): Promise<Map<string, SubjectAuthority>> {
  const participantIds = subjects.filter((s) => s.role === 'participant').map((s) => s.subjectId);
  const organizerIds = subjects.filter((s) => s.role === 'organizer').map((s) => s.subjectId);
  const out = new Map<string, SubjectAuthority>();
  if (participantIds.length > 0) {
    const { rows } = await db.query<{ id: string; auth_generation: number; lead: boolean; organizing_meta_enc: Buffer | null; content_dek_ref: string }>(
      `select p.id, p.auth_generation, (p.co_organizer_state = 'accepted') as lead, p.organizing_meta_enc, i.content_dek_ref
         from participants p join initiatives i on i.id = p.initiative_id where p.id = any($1::uuid[])`,
      [participantIds],
    );
    for (const row of rows) {
      let isVerified = false;
      if (verified && !row.lead && row.organizing_meta_enc) {
        try {
          isVerified = isVerifiedMeta(await decodeOrganizingMeta(verified.km, row.content_dek_ref, row.organizing_meta_enc));
        } catch {
          isVerified = false;
        }
      }
      out.set(row.id, { gen: row.auth_generation, lead: row.lead, verified: isVerified });
    }
  }
  if (organizerIds.length > 0) {
    const { rows } = await db.query<{ id: string; auth_generation: number }>(
      `select id, auth_generation from organizer_credentials
        where id = any($1::uuid[]) and revoked_at is null`,
      [organizerIds],
    );
    for (const row of rows) out.set(row.id, { gen: row.auth_generation, lead: true, verified: false });
  }
  return out;
}

// Re-checks, when a slow request is about to write, that the credential it signed in with is still the
// current one.
export async function sessionStillCurrent(
  db: Db,
  role: SubjectRole,
  subjectId: string,
  provedGeneration: number,
): Promise<boolean> {
  const current = await currentSubjectAuthority(db, [{ subjectId, role }]);
  return current.get(subjectId)?.gen === provedGeneration;
}

export async function sessionStillCurrentLocked(
  client: PoolClient,
  role: SubjectRole,
  subjectId: string,
  provedGeneration: number,
): Promise<boolean> {
  const table = role === 'organizer' ? 'organizer_credentials' : 'participants';
  const stillLive = role === 'organizer' ? 'and revoked_at is null' : '';
  const { rows } = await client.query<{ auth_generation: number }>(
    `select auth_generation from ${table} where id = $1 ${stillLive} for update`,
    [subjectId],
  );
  return rows[0]?.auth_generation === provedGeneration;
}

// Every member and organizer sign-in goes through here: the generation check and the new session are
// written in one transaction, under the same lock a recovery takes.
export async function issueProvedSession(
  pool: Pool,
  config: Config,
  params: { initiativeId: string; role: SubjectRole; subjectId: string; provedGeneration: number },
  alsoInside?: (client: PoolClient) => Promise<void>,
): Promise<IssuedSession> {
  return withSubjectRevocationLock(pool, params.role, params.subjectId, async (client) => {
    const issued = await issueSession(client, config, params);
    if (alsoInside) await alsoInside(client);
    return issued;
  });
}

// Runs a credential change and the revoking of its sessions in one transaction, under the token rotation
// lock.
export async function withSubjectRevocationLock<T>(
  pool: Pool,
  role: SubjectRole,
  subjectId: string,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await takeSubjectLock(client, role, subjectId);
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// The one lock every sign-in, refresh, recovery and change of keys of one person takes, held until the transaction ends.
export async function takeSubjectLock(client: PoolClient, role: SubjectRole, subjectId: string): Promise<void> {
  await client.query(`select pg_advisory_xact_lock(${REFRESH_ROTATION_LOCK_NS}, hashtext($1))`, [`${role}:${subjectId}`]);
}

export function unlockOf(session: Pick<IssuedSession, 'unlockSecret'>): { unlockSecret?: string } {
  return session.unlockSecret ? { unlockSecret: session.unlockSecret } : {};
}

// Ends one session, the row presented, and erases its unlock value. The account's other devices stay
// signed in.
export async function revokeSession(db: Db, tokenId: string): Promise<void> {
  await db.query('update refresh_tokens set revoked_at = now(), unlock_secret = null where id = $1 and revoked_at is null', [
    tokenId,
  ]);
}

// Ends every session of an account and erases their unlock values.
export async function revokeAllForSubject(db: Db, role: SubjectRole, subjectId: string): Promise<void> {
  await db.query(
    `update refresh_tokens set revoked_at = now(), unlock_secret = null
     where subject_type = $1 and subject_id = $2 and revoked_at is null`,
    [role, subjectId],
  );
}

// Sign-out ends every session of the account, on all its devices, under the token rotation lock.
export async function revokeRefreshToken(pool: Pool, presentedToken: string): Promise<void> {
  const tokenHash = hashToken(presentedToken);
  const client = await pool.connect();
  try {
    await client.query('begin');
    const pre = await client.query<{ subject_type: SubjectRole; subject_id: string }>(
      'select subject_type, subject_id from refresh_tokens where token_hash = $1',
      [tokenHash],
    );
    if (!pre.rows[0]) {
      await client.query('rollback');
      return;
    }
    const { subject_type, subject_id } = pre.rows[0];
    await client.query(`select pg_advisory_xact_lock(${REFRESH_ROTATION_LOCK_NS}, hashtext($1))`, [`${subject_type}:${subject_id}`]);
    await revokeAllForSubject(client, subject_type, subject_id);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// When a browser signs in to a different account, the account it replaces is signed out everywhere, as at
// a sign-out. Signing in again to the same account ends nothing.
export async function revokeReplacedSession(
  pool: Pool,
  presentedToken: string | undefined,
  next: { role: SubjectRole; subjectId: string },
): Promise<void> {
  if (!presentedToken) return;
  try {
    const { rows } = await pool.query<{ subject_type: SubjectRole; subject_id: string }>(
      'select subject_type, subject_id from refresh_tokens where token_hash = $1',
      [hashToken(presentedToken)],
    );
    const replaced = rows[0];
    if (!replaced || (replaced.subject_type === next.role && replaced.subject_id === next.subjectId)) return;
    await revokeRefreshToken(pool, presentedToken);
  } catch {
  }
}

// Deletes refresh-token rows that can never be used again: those past their 30 days, and unrevoked ones
// unused for over 30 minutes. The closing process runs it.
export async function sweepDeadRefreshTokens(
  db: Pick<Pool, 'query'>,
  idleTimeoutMs: number = REFRESH_IDLE_TIMEOUT_MS,
): Promise<number> {
  const result = await db.query(
    `delete from refresh_tokens
      where expires_at < now()
         or (revoked_at is null and created_at < now() - ($1::bigint * interval '1 millisecond'))`,
    [idleTimeoutMs],
  );
  return result.rowCount ?? 0;
}
