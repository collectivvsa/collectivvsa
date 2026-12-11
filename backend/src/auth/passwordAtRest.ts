// A member's password fingerprint is kept encrypted with the group's content key, so guesses at a password
// cannot be checked against a copy of the database alone. It is opened only to check an entered password.

const SEALED = 'k1.';

interface Wraps {
  wrapDek(dekRef: string, plaintext: string): Promise<Buffer>;
}
interface Unwraps {
  unwrapDek(dekRef: string, wrapped: Buffer): Promise<string>;
}

export function isSealedPasswordHash(stored: string | null | undefined): boolean {
  return typeof stored === 'string' && stored.startsWith(SEALED);
}

export async function sealPasswordHash(km: Wraps, dekRef: string, hash: string): Promise<string> {
  if (isSealedPasswordHash(hash)) return hash;
  return SEALED + (await km.wrapDek(dekRef, hash)).toString('base64');
}

export async function openPasswordHash(km: Unwraps, dekRef: string, stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  if (!isSealedPasswordHash(stored)) return stored;
  return km.unwrapDek(dekRef, Buffer.from(stored.slice(SEALED.length), 'base64')).catch(() => null);
}

export const PLAIN_PASSWORD_HASH = (column: string) => `(${column} is not null and ${column} not like '${SEALED}%')`;
