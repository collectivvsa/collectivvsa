// How a member's display name is held. The app sends a hash of the typed name, and the server finds the
// account by an HMAC-SHA-256 of that hash under a key derived (HKDF) from the group's content key.
import { createHmac, pbkdf2 } from 'node:crypto';
import { promisify } from 'node:util';
import { memoizeByCiphertext } from '../lib/memoizeByCiphertext.js';

const USERNAME_INDEX_INFO = 'username-index';

export type UsernameIndexer = { deriveDekSubkey(dekRef: string, info: string): Promise<Buffer> };
export type UsernameEncryptor = { wrapDek(dekRef: string, plaintext: string): Promise<Buffer> };
export type UsernameDecryptor = { unwrapDek(dekRef: string, wrapped: Buffer): Promise<string> };

export const UNDECRYPTABLE_USERNAME = 'unknown';

// The lookup value of a typed name: HMAC-SHA-256 of the lowercased name under a key derived from the
// content key, so two names that differ only in letter case collide.
export async function computeUsernameDigest(
  km: UsernameIndexer,
  contentDekRef: string,
  username: string,
): Promise<string> {
  const key = await km.deriveDekSubkey(contentDekRef, USERNAME_INDEX_INFO);
  return createHmac('sha256', key).update(username.toLowerCase()).digest('hex');
}

export const USERNAME_HASH_ROUNDS = 10_000;
export const USERNAME_HASH_PATTERN = '^[A-Za-z0-9_-]{43}$';
const USERNAME_HASH_INDEX_INFO = 'username-hash-index';

const pbkdf2Async = promisify(pbkdf2);

// The hash the app makes of a typed name: PBKDF2-SHA-256 with 10,000 rounds over the lowercased name,
// salted with the group.
export async function usernameHashOf(initiativeId: string, username: string): Promise<string> {
  const salt = Buffer.concat([Buffer.from('cva username v1', 'utf8'), Buffer.from([0]), Buffer.from(initiativeId, 'utf8')]);
  return (await pbkdf2Async(username.toLowerCase(), salt, USERNAME_HASH_ROUNDS, 32, 'sha256')).toString('base64url');
}

export async function computeUsernameHashDigest(km: UsernameIndexer, contentDekRef: string, usernameHash: string): Promise<string> {
  const key = await km.deriveDekSubkey(contentDekRef, USERNAME_HASH_INDEX_INFO);
  return createHmac('sha256', key).update(usernameHash).digest('hex');
}

export type NameKey = { username: string } | { usernameHash: string };

// Routes take a name only as the app's hash. A body that also carries the typed name gives no name.
export function nameKeyFrom(body: { username?: string; usernameHash?: string }): { usernameHash: string } | null {
  return body.usernameHash !== undefined && body.username === undefined ? { usernameHash: body.usernameHash } : null;
}

export const nameKeyText = (key: NameKey): string => ('usernameHash' in key ? key.usernameHash : key.username);

export async function bothUsernameDigests(
  km: UsernameIndexer,
  contentDekRef: string,
  initiativeId: string,
  username: string,
): Promise<{ usernameDigest: string; usernameHashDigest: string; usernameHash: string }> {
  const [usernameDigest, hash] = await Promise.all([computeUsernameDigest(km, contentDekRef, username), usernameHashOf(initiativeId, username)]);
  return { usernameDigest, usernameHashDigest: await computeUsernameHashDigest(km, contentDekRef, hash), usernameHash: hash };
}

export interface NameColumns {
  usernameEnc: Buffer | null;
  usernameDigest: string | null;
  usernameHashDigest: string;
  usernameHashEnc: Buffer;
  usernameHash: string;
}

// What writing a name stores. From the app's hash: its lookup value and the hash encrypted with the
// content key, and no name. From a typed name: also the name encrypted with the content key, and its
// lookup value.
export async function nameColumns(
  km: UsernameIndexer & UsernameEncryptor,
  contentDekRef: string,
  initiativeId: string,
  key: NameKey,
): Promise<NameColumns> {
  if ('usernameHash' in key) {
    const [usernameHashDigest, usernameHashEnc] = await Promise.all([
      computeUsernameHashDigest(km, contentDekRef, key.usernameHash),
      km.wrapDek(contentDekRef, key.usernameHash),
    ]);
    return { usernameEnc: null, usernameDigest: null, usernameHashDigest, usernameHashEnc, usernameHash: key.usernameHash };
  }
  const [usernameEnc, digests] = await Promise.all([
    encryptUsername(km, contentDekRef, key.username),
    bothUsernameDigests(km, contentDekRef, initiativeId, key.username),
  ]);
  return {
    usernameEnc,
    usernameDigest: digests.usernameDigest,
    usernameHashDigest: digests.usernameHashDigest,
    usernameHashEnc: await km.wrapDek(contentDekRef, digests.usernameHash),
    usernameHash: digests.usernameHash,
  };
}

export async function storedNameHash(
  km: UsernameDecryptor,
  contentDekRef: string,
  initiativeId: string,
  stored: { usernameHashEnc: Buffer | null; usernameEnc: Buffer | null },
): Promise<string | null> {
  try {
    if (stored.usernameHashEnc) return await km.unwrapDek(contentDekRef, stored.usernameHashEnc);
    if (stored.usernameEnc) return await usernameHashOf(initiativeId, await km.unwrapDek(contentDekRef, stored.usernameEnc));
  } catch {
    return null;
  }
  return null;
}

export function encryptUsername(km: UsernameEncryptor, contentDekRef: string, username: string): Promise<Buffer> {
  return km.wrapDek(contentDekRef, username);
}

export interface SealedName {
  handle: string;
  sealed: string;
  hash: string;
}

// A member's name as their own app sealed it, and its hash, both decrypted from the content key so that
// readers' apps can open the name and check it. Empty until that app has sealed it.
export async function sealedNameOf(
  km: UsernameDecryptor,
  contentDekRef: string,
  handle: string | null,
  sealedEnc: Buffer | null,
  hashEnc: Buffer | null,
): Promise<SealedName | null> {
  if (!handle || !sealedEnc || !hashEnc) return null;
  try {
    const [sealed, hash] = await Promise.all([km.unwrapDek(contentDekRef, sealedEnc), km.unwrapDek(contentDekRef, hashEnc)]);
    return sealed && hash ? { handle, sealed, hash } : null;
  } catch {
    return null;
  }
}

export async function decryptUsername(
  km: UsernameDecryptor,
  contentDekRef: string,
  enc: Buffer | null,
): Promise<string | null> {
  if (!enc) return null;
  try {
    return await km.unwrapDek(contentDekRef, enc);
  } catch {
    return UNDECRYPTABLE_USERNAME;
  }
}

export function pageUsernameDecrypter(
  km: UsernameDecryptor,
  contentDekRef: string,
): (enc: Buffer | null) => Promise<string | null> {
  const decrypt = memoizeByCiphertext((enc: Buffer) => decryptUsername(km, contentDekRef, enc));
  return (enc) => (enc ? decrypt(enc) : Promise.resolve(null));
}
