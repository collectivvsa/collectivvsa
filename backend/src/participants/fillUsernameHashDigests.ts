// A one-time job for accounts that have only a stored name: it opens each name with its group's content
// key, makes the hash the app would send, and stores that hash's lookup value and the hash, encrypted.
import type { Pool } from 'pg';
import {
  computeUsernameHashDigest,
  decryptUsername,
  UNDECRYPTABLE_USERNAME,
  usernameHashOf,
  type UsernameDecryptor,
  type UsernameEncryptor,
  type UsernameIndexer,
} from './username.js';

export async function fillUsernameHashDigests(
  db: Pool,
  km: UsernameIndexer & UsernameDecryptor & UsernameEncryptor,
  { batch = 200 }: { batch?: number } = {},
): Promise<{ filled: number; unopenable: number; refused: number; remaining: number }> {
  let filled = 0;
  let unopenable = 0;
  let refused = 0;
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const { rows } = await db.query<{ id: string; initiative_id: string; username_enc: Buffer; content_dek_ref: string }>(
      `select p.id, p.initiative_id, p.username_enc, i.content_dek_ref
         from participants p join initiatives i on i.id = p.initiative_id
        where p.username_enc is not null and (p.username_hash_digest is null or p.username_hash_enc is null) and p.id > $1
        order by p.id limit $2`,
      [after, batch],
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      after = row.id;
      const name = await decryptUsername(km, row.content_dek_ref, row.username_enc);
      if (name === null || name === UNDECRYPTABLE_USERNAME) {
        unopenable += 1;
        continue;
      }
      const hash = await usernameHashOf(row.initiative_id, name);
      const digest = await computeUsernameHashDigest(km, row.content_dek_ref, hash);
      try {
        const res = await db.query(
          `update participants set username_hash_digest = coalesce(username_hash_digest, $2), username_hash_enc = coalesce(username_hash_enc, $3)
            where id = $1 and (username_hash_digest is null or username_hash_enc is null)`,
          [row.id, digest, await km.wrapDek(row.content_dek_ref, hash)],
        );
        filled += res.rowCount ?? 0;
      } catch {
        refused += 1;
      }
    }
  }
  const { rows } = await db.query<{ n: string }>(
    'select count(*)::text as n from participants where username_enc is not null and (username_hash_digest is null or username_hash_enc is null)',
  );
  return { filled, unopenable, refused, remaining: Number(rows[0]?.n ?? 0) };
}
