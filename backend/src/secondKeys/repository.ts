// A member's second half: an ML-KEM-768 key beside their P-256 key, signed by it, and the random bytes it is made
// from, sealed in their browser under each secret they have. The server stores them and cannot open any.
import { createPublicKey, verify } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

type Queryable = Pool | PoolClient;

const B64URL = '[A-Za-z0-9_-]';
export const KEM_PUBLIC_KEY_PATTERN = `^${B64URL}{1579}$`;
export const SECOND_SIGNATURE_PATTERN = `^${B64URL}{86}$`;
export const SEALED_SECOND_PATTERN = `^w1\\.${B64URL}{16}\\.${B64URL}{150}$`;

// The older and the newer form of each stored copy, for every route that takes one. The newer form of a copy handed to
// another person is locked by both kinds of key, and a member's own by random bytes only they have.
export const HANDED_OVER_PATTERN = `^(v2(\\.${B64URL}+){3}|v3(\\.${B64URL}+){4})\\.${B64URL}{43}$`;
export const HANDED_OVER_MAX = 2000;
export const OWN_COPY_PATTERN = `^s[12]\\.${B64URL}+\\.${B64URL}+$`;
export const RENEWAL_BODY_LIMIT = 8 * 1024 * 1024;
export const GRANT_BODY_LIMIT = 4 * 1024 * 1024;

export interface SecondHalfGiven {
  kemPublicKey: string;
  signature: string;
}
export type SecretKind = 'password' | 'recovery' | 'key' | 'keyRecovery';
const COLUMN: Record<SecretKind, string> = {
  password: 'sealed_by_password',
  recovery: 'sealed_by_recovery',
  key: 'sealed_by_key',
  keyRecovery: 'sealed_by_key_recovery',
};

export const sealedSecondSchema = { type: 'string', pattern: SEALED_SECOND_PATTERN } as const;
export const secondHalfSchema = {
  type: 'object',
  required: ['kemPublicKey', 'signature'],
  additionalProperties: false,
  properties: {
    kemPublicKey: { type: 'string', pattern: KEM_PUBLIC_KEY_PATTERN },
    signature: { type: 'string', pattern: SECOND_SIGNATURE_PATTERN },
  },
} as const;

export type KeyFormRefusal =
  | 'second_copy_missing'
  | 'second_half_gone'
  | 'second_half_exists'
  | 'second_half_not_signed'
  | 'older_form';

// Answered as 409 with its code. Nothing of the request it ends is saved.
export class KeyFormRefused extends Error {
  constructor(readonly code: KeyFormRefusal) {
    super(code);
    this.name = 'KeyFormRefused';
  }
}
export const KEY_FORM_SQLSTATES: ReadonlyMap<string, KeyFormRefusal> = new Map([
  ['CVA01', 'older_form'],
  ['CVA02', 'second_copy_missing'],
]);

// What a member's P-256 key signs: itself, and the ML-KEM key it vouches for.
export function secondHalfSignedText(publicKey: string, kemPublicKey: string): string {
  return `cva second half v1|${publicKey}|${kemPublicKey}`;
}

export function secondHalfSignatureChecks(publicKey: string, given: SecondHalfGiven): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64url'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec') return false;
    return verify('sha256', Buffer.from(secondHalfSignedText(publicKey, given.kemPublicKey)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(given.signature, 'base64url'));
  } catch {
    return false;
  }
}

// Beside a member's public key, wherever one is given to an app that will lock something to that member.
export async function nameSecondHalves<T extends object>(db: Queryable, initiativeId: string, rows: readonly T[], keyOf: (row: T) => string): Promise<Array<T & { second?: SecondHalfGiven }>> {
  if (rows.length === 0) return [];
  const { rows: halves } = await db.query<{ public_key: string; kem_public_key: string; signature: string }>(
    `select s.public_key, s.kem_public_key, s.signature from member_second_keys s join participants p on p.id = s.participant_id and p.public_key = s.public_key
      where s.initiative_id = $1 and s.public_key = any($2::text[])`,
    [initiativeId, [...new Set(rows.map(keyOf))]],
  );
  const byKey = new Map(halves.map((h) => [h.public_key, { kemPublicKey: h.kem_public_key, signature: h.signature }]));
  return rows.map((row) => {
    const second = byKey.get(keyOf(row));
    return second ? { ...row, second } : row;
  });
}

// A member's own second half, with the copy sealed under the secret they are signing in with, for their browser to open.
export async function ownSecondHalf(db: Queryable, participantId: string, kind: SecretKind): Promise<(SecondHalfGiven & { sealed: string | null }) | null> {
  const { rows } = await db.query<{ kem_public_key: string; signature: string; sealed: string | null }>(
    `select s.kem_public_key, s.signature, s.${COLUMN[kind]} as sealed
       from member_second_keys s join participants p on p.id = s.participant_id and p.public_key = s.public_key
      where s.participant_id = $1`,
    [participantId],
  );
  const row = rows[0];
  return row ? { kemPublicKey: row.kem_public_key, signature: row.signature, sealed: row.sealed } : null;
}

export async function ownSecondHalfOfCredential(db: Queryable, credentialId: string, kind: 'key' | 'keyRecovery'): Promise<(SecondHalfGiven & { sealed: string | null }) | null> {
  const participantId = await participantOfCredential(db, credentialId);
  return participantId ? ownSecondHalf(db, participantId, kind) : null;
}
export async function participantOfCredential(db: Queryable, credentialId: string): Promise<string | null> {
  const { rows } = await db.query<{ participant_id: string }>('select participant_id from organizer_credentials where id = $1', [credentialId]);
  return rows[0]?.participant_id ?? null;
}

// An app says with each sign-in and refresh that it reads the newer forms. One that does not is asked to update, if the
// member has a second half, rather than let in to find their keys missing.
export const readsNewerForms = (request: { query: unknown }): boolean => (request.query as { forms?: unknown } | null)?.forms === '2';

export async function hasSecondHalf(db: Queryable, participantId: string): Promise<boolean> {
  const { rows } = await db.query(
    'select 1 from member_second_keys s join participants p on p.id = s.participant_id and p.public_key = s.public_key where s.participant_id = $1',
    [participantId],
  );
  return rows.length > 0;
}

// Called after a member's key was locked again, in the same transaction. A member with a second half must bring it
// sealed under the same secrets, or nothing is changed.
export async function keepSecondHalf(
  client: PoolClient,
  who: { participantId: string; initiativeId: string },
  given: SecondHalfGiven | null,
  copies: Partial<Record<SecretKind, string | null | undefined>>,
): Promise<void> {
  const kinds = Object.keys(copies) as SecretKind[];
  const values = kinds.map((k) => copies[k] ?? null);
  const { rows } = await client.query<{ public_key: string | null; kem_public_key: string | null }>(
    `select p.public_key, s.kem_public_key from participants p
       left join member_second_keys s on s.participant_id = p.id and s.public_key = p.public_key
      where p.id = $1 and p.initiative_id = $2 for no key update of p`,
    [who.participantId, who.initiativeId],
  );
  const publicKey = rows[0]?.public_key ?? null;
  const held = rows[0]?.kem_public_key ?? null;
  if (!held) {
    if (!given) {
      if (values.some((v) => v !== null)) throw new KeyFormRefused('second_half_gone');
      return;
    }
    if (!publicKey || !secondHalfSignatureChecks(publicKey, given)) throw new KeyFormRefused('second_half_not_signed');
    if (kinds.length === 0 || values.some((v) => v === null)) throw new KeyFormRefused('second_copy_missing');
    await client.query(
      `insert into member_second_keys (participant_id, initiative_id, public_key, kem_public_key, signature, ${kinds.map((k) => COLUMN[k]).join(', ')})
       values ($1, $2, $3, $4, $5, ${kinds.map((_, i) => `$${i + 6}`).join(', ')})`,
      [who.participantId, who.initiativeId, publicKey, given.kemPublicKey, given.signature, ...values],
    );
    return;
  }
  if (given && given.kemPublicKey !== held) throw new KeyFormRefused('second_half_exists');
  if (values.some((v) => v === null)) throw new KeyFormRefused('second_copy_missing');
  if (kinds.length === 0) return;
  await client.query(
    `update member_second_keys set ${kinds.map((k, i) => `${COLUMN[k]} = $${i + 2}`).join(', ')} where participant_id = $1`,
    [who.participantId, ...values],
  );
}

export async function keepSecondHalfOfCredential(
  client: PoolClient,
  credentialId: string,
  initiativeId: string,
  given: SecondHalfGiven | null,
  copies: Partial<Record<'key' | 'keyRecovery', string | null | undefined>>,
): Promise<void> {
  const participantId = await participantOfCredential(client, credentialId);
  if (participantId) await keepSecondHalf(client, { participantId, initiativeId }, given, copies);
}

// Taken before an organizer's keys are changed, so two changes for one person wait for each other instead of colliding.
export async function holdRowsOfCredential(client: PoolClient, credentialId: string): Promise<void> {
  const { rows } = await client.query<{ participant_id: string | null }>('select participant_id from organizer_credentials where id = $1 for no key update', [credentialId]);
  if (rows[0]?.participant_id) await client.query('select 1 from participants where id = $1 for no key update', [rows[0].participant_id]);
}

// The copy made under the member password chosen with a handover offer or a return, kept until that is decided.
export async function keepPendingSecondHalf(client: PoolClient, participantId: string, sealed: string | null | undefined): Promise<void> {
  const has = await hasSecondHalf(client, participantId);
  if (!has) {
    if (sealed) throw new KeyFormRefused('second_half_gone');
    return;
  }
  if (!sealed) throw new KeyFormRefused('second_copy_missing');
  await client.query('update member_second_keys set pending_by_password = $2 where participant_id = $1', [participantId, sealed]);
}

export async function promotePendingSecondHalf(client: PoolClient, participantId: string): Promise<void> {
  await client.query(
    'update member_second_keys set sealed_by_password = pending_by_password, pending_by_password = null where participant_id = $1 and pending_by_password is not null',
    [participantId],
  );
}
