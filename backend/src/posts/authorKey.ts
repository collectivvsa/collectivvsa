// Checks the key fingerprint sent beside a sealed text that names its writer. A member's must be the
// fingerprint of the public key on their member row. Text in the organizer's voice must carry none.
import type { Pool, PoolClient } from 'pg';
import { keyFingerprint } from './sealedText.js';

type Queryable = Pool | PoolClient;

export async function authorKeyRefusal(
  db: Queryable,
  writerId: string | null,
  sent: string | undefined,
): Promise<'update_required' | 'author_key_mismatch' | 'author_key_not_allowed' | null> {
  if (writerId === null) return sent === undefined ? null : 'author_key_not_allowed';
  if (sent === undefined) return 'update_required';
  const { rows } = await db.query<{ public_key: string | null }>('select public_key from participants where id = $1', [writerId]);
  return rows[0]?.public_key && keyFingerprint(rows[0].public_key) === sent ? null : 'author_key_mismatch';
}
