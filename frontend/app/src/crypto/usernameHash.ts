// The value the app sends in place of a typed username: PBKDF2-SHA-256 with 10,000 rounds over the
// lowercased name, salted with the group's id. The name itself is not sent.
import { b64urlEncode } from './bytes';

export const USERNAME_HASH_ROUNDS = 10_000;

// The username rule. The app applies it before hashing, since the server receives only the hash.
export const NAME_RULE = /^[a-zA-Z0-9_.-]{3,32}$/;

export async function usernameHash(initiativeId: string, username: string): Promise<string> {
  const enc = new TextEncoder();
  const prefix = enc.encode('cva username v1');
  const group = enc.encode(initiativeId);
  const salt = new Uint8Array(prefix.length + 1 + group.length);
  salt.set(prefix, 0);
  salt.set(group, prefix.length + 1);
  const key = await crypto.subtle.importKey('raw', enc.encode(username.toLowerCase()), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: USERNAME_HASH_ROUNDS, hash: 'SHA-256' }, key, 256);
  return b64urlEncode(new Uint8Array(bits));
}
