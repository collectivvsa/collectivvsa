import { ApiError } from '../api/client';
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';

const V = 'cva-e2ee-v1';

export const PASSWORD_ITERATIONS = 600_000;
export const SALT_BYTES = 16;

export interface DerivedSecrets {
  readonly signIn: string;
  readonly lockKey: CryptoKey;
}

async function split(base: CryptoKey, salt: Uint8Array<ArrayBuffer>): Promise<DerivedSecrets> {
  const signIn = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(`${V} sign-in`) }, base, 256);
  const lockKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf8(`${V} lock`) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
  return { signIn: b64urlEncode(new Uint8Array(signIn)), lockKey };
}

export function newSalt(): string {
  return b64urlEncode(randomBytes(SALT_BYTES));
}

export async function deriveFromPassword(password: string, salt: string, iterations = PASSWORD_ITERATIONS): Promise<DerivedSecrets> {
  const saltBytes = b64urlDecode(salt);
  if (saltBytes.length !== SALT_BYTES) throw new Error('salt must be 16 bytes');
  const material = await crypto.subtle.importKey('raw', utf8(password.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const stretched = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, material, 256);
  const base = await crypto.subtle.importKey('raw', stretched, 'HKDF', false, ['deriveBits', 'deriveKey']);
  return split(base, saltBytes);
}

export const ORGANIZER_KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;

export async function deriveFromSecret(secret: string, purpose: 'organizer-key' | 'recovery-code'): Promise<DerivedSecrets> {
  if (purpose === 'organizer-key' && !ORGANIZER_KEY_SHAPE.test(secret)) throw new ApiError(403, 'organizer_key_incorrect');
  const base = await crypto.subtle.importKey('raw', utf8(secret), 'HKDF', false, ['deriveBits', 'deriveKey']);
  return split(base, utf8(`${V} ${purpose}`));
}

const MEMBER_KEY = { name: 'ECDH', namedCurve: 'P-256' } as const;

export function generateMemberKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(MEMBER_KEY, true, ['deriveKey', 'deriveBits']);
}

export async function exportPublicKey(key: CryptoKey): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('spki', key)));
}

export function importPublicKey(spki: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', b64urlDecode(spki), MEMBER_KEY, true, []);
}

export async function publicKeyOf(privateKey: CryptoKey): Promise<string> {
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', privateKey);
  const publicKey = await crypto.subtle.importKey('jwk', { kty, crv, x, y, ext: true }, MEMBER_KEY, true, []);
  return exportPublicKey(publicKey);
}

export async function checkedPublicKey(privateKey: CryptoKey, named: string): Promise<string> {
  const own = await publicKeyOf(privateKey);
  if (own !== named) throw new Error('the public key does not belong to this private key');
  return own;
}

export type LockPurpose = 'password' | 'recovery-code' | 'organizer-key' | 'device';

const lockLabel = (purpose: LockPurpose) => utf8(`${V} private key, locked by ${purpose}`);

export async function lockPrivateKey(privateKey: CryptoKey, lockKey: CryptoKey, purpose: LockPurpose): Promise<string> {
  const iv = randomBytes(12);
  const sealed = await crypto.subtle.wrapKey('pkcs8', privateKey, lockKey, { name: 'AES-GCM', iv, additionalData: lockLabel(purpose) });
  return `v1.${b64urlEncode(iv)}.${b64urlEncode(new Uint8Array(sealed))}`;
}

export async function unlockPrivateKey(locked: string, lockKey: CryptoKey, purpose: LockPurpose, extractable = false): Promise<CryptoKey> {
  const [version, iv, body, extra] = locked.split('.');
  if (version !== 'v1' || !iv || !body || extra !== undefined) throw new Error('unknown locked key format');
  return crypto.subtle.unwrapKey(
    'pkcs8',
    b64urlDecode(body),
    lockKey,
    { name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: lockLabel(purpose) },
    MEMBER_KEY,
    extractable,
    ['deriveKey', 'deriveBits'],
  );
}

export async function usable(privateKey: CryptoKey): Promise<CryptoKey> {
  if (!privateKey.extractable) return privateKey;
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privateKey);
  return crypto.subtle.importKey('pkcs8', pkcs8, MEMBER_KEY, false, ['deriveKey', 'deriveBits']);
}

export async function deviceLockKey(unlockSecret: string, owner?: { initiativeId: string; subjectId: string }): Promise<CryptoKey> {
  const secret = b64urlDecode(unlockSecret);
  if (secret.length !== 32) throw new Error('unlock secret must be 32 bytes');
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  const info = owner ? `${V} device lock|${owner.initiativeId}|${owner.subjectId}` : `${V} device lock`;
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: utf8(`${V} device`), info: utf8(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['wrapKey', 'unwrapKey'],
  );
}
