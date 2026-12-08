// Decides whether an access token's account was revoked. A Redis marker, set when a member leaves or a
// credential is retired, answers first. Then the database: a deleted member row, a retired credential or a
// moved generation means revoked. A failed lookup throws, so the caller refuses.
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { SubjectRole } from './jwt.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export class RevocationCheckUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('revocation status is unavailable (the durable check of the credential failed)', options);
    this.name = 'RevocationCheckUnavailableError';
  }
}

const revokedKey = (subjectId: string) => `revoked-subject:${subjectId}`;

// The marker lasts 15 minutes, as long as an access token can live.
export async function revokeSubjectAccessTokens(redis: Redis, subjectId: string): Promise<void> {
  await redis.set(revokedKey(subjectId), '1', 'EX', ACCESS_TOKEN_TTL_SECONDS);
}

export async function isSubjectRevoked(redis: Redis, claims: { subjectId: string; role: SubjectRole; gen: number }, db: Pool): Promise<boolean> {
  let redisExists: number | null = null;
  try {
    redisExists = await redis.exists(revokedKey(claims.subjectId));
  } catch {
    redisExists = null;
  }
  if (redisExists === 1) return true;

  if (claims.role === 'organizer') {
    try {
      const { rows } = await db.query<{ auth_generation: number }>(
        'select auth_generation from organizer_credentials where id = $1 and revoked_at is null',
        [claims.subjectId],
      );
      const row = rows[0];
      if (!row) return true;
      return row.auth_generation !== claims.gen;
    } catch (err) {
      throw new RevocationCheckUnavailableError({ cause: err });
    }
  }

  if (claims.role !== 'participant') return false;
  try {
    const { rows } = await db.query<{ auth_generation: number }>(
      'select auth_generation from participants where id = $1',
      [claims.subjectId],
    );
    const row = rows[0];
    if (!row) return true;
    return row.auth_generation !== claims.gen;
  } catch (err) {
    throw new RevocationCheckUnavailableError({ cause: err });
  }
}
