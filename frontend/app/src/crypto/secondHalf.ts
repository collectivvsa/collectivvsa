// A member's second half: an ML-KEM-768 key beside their P-256 key, so what is handed to them is locked by both, and 32
// random bytes that lock their own copies. Made in the browser, and sealed there under their password, recovery code or
// organizer key before the server stores it.
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { onSessionEnd } from './sessionEnd';

const KEM_SEED_BYTES = 64;
const OWN_BYTES = 32;
export const SECOND_HALF_BYTES = KEM_SEED_BYTES + OWN_BYTES;

export interface SecondHalfPublic {
  kemPublicKey: string;
  signature: string;
}

export interface OwnSecondHalf extends SecondHalfPublic {
  readonly publicKey: string;
  readonly kemPrivateKey: Uint8Array<ArrayBuffer>;
  readonly ownBase: CryptoKey;
}

const library = async () => (await import('@noble/post-quantum/ml-kem.js')).ml_kem768;

const AES = { name: 'AES-GCM', length: 256 } as const;
const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

// What the P-256 key signs: itself, and the ML-KEM key it vouches for.
export function secondHalfSignedText(publicKey: string, kemPublicKey: string): string {
  return `cva second half v1|${publicKey}|${kemPublicKey}`;
}

async function asSigner(privateKey: CryptoKey): Promise<CryptoKey> {
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', privateKey);
  return crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, ECDSA, false, ['sign']);
}

async function opened(bytes: Uint8Array<ArrayBuffer>, publicKey: string, signature: string): Promise<OwnSecondHalf> {
  if (bytes.length !== SECOND_HALF_BYTES) throw new Error('not a second half');
  const pair = (await library()).keygen(bytes.slice(0, KEM_SEED_BYTES));
  return {
    publicKey,
    kemPublicKey: b64urlEncode(pair.publicKey),
    signature,
    kemPrivateKey: pair.secretKey as Uint8Array<ArrayBuffer>,
    ownBase: await crypto.subtle.importKey('raw', bytes.slice(KEM_SEED_BYTES), 'HKDF', false, ['deriveKey']),
  };
}

// A new one, from 96 random bytes, signed by the member's own P-256 key.
export async function makeSecondHalf(privateKey: CryptoKey, publicKey: string): Promise<{ half: OwnSecondHalf; bytes: Uint8Array<ArrayBuffer> }> {
  const bytes = randomBytes(SECOND_HALF_BYTES);
  const unsigned = await opened(bytes, publicKey, '');
  const signature = await crypto.subtle.sign(SIGN, await asSigner(privateKey), utf8(secondHalfSignedText(publicKey, unsigned.kemPublicKey)));
  return { half: { ...unsigned, signature: b64urlEncode(new Uint8Array(signature)) }, bytes };
}

// The bytes are sealed with AES-256-GCM under a key of their own, derived from the member's secret in the browser. Which
// secret it was, and which public key they belong to, are bound in.
export type SecondLockPurpose = 'password' | 'recovery-code' | 'organizer-key' | 'device';
const sealLabel = (purpose: SecondLockPurpose, publicKey: string, kemPublicKey: string) =>
  utf8(`cva second half, sealed by ${purpose} w1|${publicKey}|${kemPublicKey}`);

export async function sealSecondHalf(bytes: Uint8Array<ArrayBuffer>, lock: CryptoKey, purpose: SecondLockPurpose, publicKey: string, kemPublicKey: string): Promise<string> {
  const iv = randomBytes(12);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: sealLabel(purpose, publicKey, kemPublicKey) }, lock, bytes);
  return `w1.${b64urlEncode(iv)}.${b64urlEncode(new Uint8Array(sealed))}`;
}

export async function openSecondHalfBytes(sealed: string, lock: CryptoKey, purpose: SecondLockPurpose, publicKey: string, kemPublicKey: string): Promise<Uint8Array<ArrayBuffer>> {
  const [version, iv, body, extra] = sealed.split('.');
  if (version !== 'w1' || !iv || !body || extra !== undefined) throw new Error('unknown second half format');
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: sealLabel(purpose, publicKey, kemPublicKey) }, lock, b64urlDecode(body),
  ));
}

// Opening works out the ML-KEM public key from the bytes. One the server named that is not theirs opens nothing, since the
// bytes were sealed naming both public keys.
export async function openSecondHalf(named: SecondHalfPublic & { sealed: string }, lock: CryptoKey, purpose: SecondLockPurpose, publicKey: string): Promise<OwnSecondHalf> {
  const bytes = await openSecondHalfBytes(named.sealed, lock, purpose, publicKey, named.kemPublicKey);
  try {
    return await opened(bytes, publicKey, named.signature);
  } finally {
    bytes.fill(0);
  }
}

export type NamedSecondHalf = SecondHalfPublic & { sealed: string | null };

// When a member's key is locked again, for a new password, code or organizer key, the second half is opened with the secret
// they have and sealed under the new ones, in the browser.
export interface CarriedSecondHalf {
  readonly public: SecondHalfPublic;
  readonly half: OwnSecondHalf;
  under(lock: CryptoKey, purpose: SecondLockPurpose): Promise<string>;
}
function carried(half: OwnSecondHalf, bytes: Uint8Array<ArrayBuffer>): CarriedSecondHalf {
  return {
    public: { kemPublicKey: half.kemPublicKey, signature: half.signature },
    half,
    under: (lock, purpose) => sealSecondHalf(bytes, lock, purpose, half.publicKey, half.kemPublicKey),
  };
}
export async function carrySecondHalf(named: NamedSecondHalf | undefined, lock: CryptoKey, purpose: SecondLockPurpose, publicKey: string): Promise<CarriedSecondHalf | null> {
  if (!named) return null;
  if (!named.sealed) throw new Error('this secret has no copy of the second half');
  const half = await openSecondHalf({ ...named, sealed: named.sealed }, lock, purpose, publicKey);
  return carried(half, await openSecondHalfBytes(named.sealed, lock, purpose, publicKey, half.kemPublicKey));
}
export async function newSecondHalfFor(privateKey: CryptoKey, publicKey: string): Promise<CarriedSecondHalf> {
  const { half, bytes } = await makeSecondHalf(privateKey, publicKey);
  holdSecondHalf(privateKey, half);
  return carried(half, bytes);
}

// This page's copy, held in memory beside the member's private key and gone when the session ends. The
// device's own copy is locked (memberKeys.ts).
let held = new WeakMap<CryptoKey, OwnSecondHalf>();
export function holdSecondHalf(privateKey: CryptoKey, half: OwnSecondHalf): void {
  held.set(privateKey, half);
}
export const secondHalfHeld = (privateKey: CryptoKey): OwnSecondHalf | null => held.get(privateKey) ?? null;

export class SecondHalfMissingError extends Error {
  constructor() {
    super('this needs the second half of the member’s key');
    this.name = 'SecondHalfMissingError';
  }
}

// The second halves the server names beside other members' public keys. One is used only if its signature is that public
// key's own.
let named = new Map<string, SecondHalfPublic>();
let checkedOnes = new Map<string, Promise<SecondHalfPublic | null>>();
onSessionEnd(() => {
  held = new WeakMap();
  named = new Map();
  checkedOnes = new Map();
});

export function noteSecondHalves(rows: Iterable<{ publicKey: string; second?: SecondHalfPublic | null }>): void {
  for (const { publicKey, second } of rows) {
    if (!second) continue;
    const before = named.get(publicKey);
    if (before?.kemPublicKey === second.kemPublicKey && before.signature === second.signature) continue;
    named.set(publicKey, { kemPublicKey: second.kemPublicKey, signature: second.signature });
    checkedOnes.delete(publicKey);
  }
}

export function forgetSecondHalves(publicKeys: Iterable<string>): void {
  for (const publicKey of publicKeys) {
    named.delete(publicKey);
    checkedOnes.delete(publicKey);
  }
}

export async function secondHalfVouched(publicKey: string, second: SecondHalfPublic): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('spki', b64urlDecode(publicKey), ECDSA, false, ['verify']);
    return await crypto.subtle.verify(SIGN, key, b64urlDecode(second.signature), utf8(secondHalfSignedText(publicKey, second.kemPublicKey)));
  } catch {
    return false;
  }
}

export function secondHalfFor(publicKey: string): Promise<SecondHalfPublic | null> {
  const known = checkedOnes.get(publicKey);
  if (known) return known;
  const second = named.get(publicKey);
  if (!second) return Promise.resolve(null);
  const check = secondHalfVouched(publicKey, second).then((ok) => (ok ? second : null));
  checkedOnes.set(publicKey, check);
  return check;
}

// The lock on what is handed to somebody: HKDF-SHA-256 over the ML-KEM secret and then the P-256 secret, bound to what it
// is for, both of the receiver's public keys and both public parts sent. Opening it needs both private keys.
async function bothLock(
  kemSecret: Uint8Array, p256Secret: ArrayBuffer, sent: { ephemeral: string; ciphertext: string }, to: { publicKey: string; kemPublicKey: string }, what: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> {
  const secret = new Uint8Array(kemSecret.length + p256Secret.byteLength);
  secret.set(kemSecret, 0);
  secret.set(new Uint8Array(p256Secret), kemSecret.length);
  try {
    const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
    const used = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`${sent.ephemeral}|${sent.ciphertext}|${to.publicKey}|${to.kemPublicKey}`)));
    const info = new Uint8Array(what.length + used.length);
    info.set(what, 0);
    info.set(used, what.length);
    return await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: b64urlDecode(sent.ephemeral), info }, base, AES, false, ['encrypt', 'decrypt']);
  } finally {
    secret.fill(0);
    kemSecret.fill(0);
  }
}

const importEcdh = (publicKey: string) => crypto.subtle.importKey('spki', b64urlDecode(publicKey), ECDH, true, []);

export interface SealedToBoth {
  ephemeral: string;
  ciphertext: string;
  iv: string;
  sealed: string;
}

export async function sealToBoth(raw: Uint8Array<ArrayBuffer>, publicKey: string, second: SecondHalfPublic, what: Uint8Array<ArrayBuffer>): Promise<SealedToBoth> {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const ephemeral = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)));
  const p256Secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importEcdh(publicKey) }, pair.privateKey, 256);
  const made = (await library()).encapsulate(b64urlDecode(second.kemPublicKey));
  const ciphertext = b64urlEncode(made.cipherText);
  const lock = await bothLock(made.sharedSecret, p256Secret, { ephemeral, ciphertext }, { publicKey, kemPublicKey: second.kemPublicKey }, what);
  const iv = randomBytes(12);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, lock, raw);
  return { ephemeral, ciphertext, iv: b64urlEncode(iv), sealed: b64urlEncode(new Uint8Array(sealed)) };
}

export async function openWithBoth(
  sent: SealedToBoth, privateKey: CryptoKey, what: Uint8Array<ArrayBuffer>,
): Promise<ArrayBuffer> {
  const half = secondHalfHeld(privateKey);
  if (!half) throw new SecondHalfMissingError();
  const p256Secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importEcdh(sent.ephemeral) }, privateKey, 256);
  const kemSecret = (await library()).decapsulate(b64urlDecode(sent.ciphertext), half.kemPrivateKey);
  const lock = await bothLock(kemSecret, p256Secret, sent, half, what);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(sent.iv), additionalData: what }, lock, b64urlDecode(sent.sealed));
}

// A member's own copies, once they have a second half: AES-256-GCM under a key from their 32 random bytes, with no public
// key anywhere in it.
function ownKeyFromHalf(half: OwnSecondHalf, ownPublicKey: string, what: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: b64urlDecode(ownPublicKey), info: what }, half.ownBase, AES, false, ['encrypt', 'decrypt']);
}

export async function ownCopyKey(privateKey: CryptoKey, ownPublicKey: string, what: Uint8Array<ArrayBuffer>, older: () => Promise<CryptoKey>): Promise<{ form: '1' | '2'; key: CryptoKey }> {
  const half = secondHalfHeld(privateKey);
  return half ? { form: '2', key: await ownKeyFromHalf(half, ownPublicKey, what) } : { form: '1', key: await older() };
}

export async function ownCopyKeyFor(form: string, privateKey: CryptoKey, ownPublicKey: string, what: Uint8Array<ArrayBuffer>, older: () => Promise<CryptoKey>): Promise<CryptoKey> {
  if (form === '1') return older();
  if (form !== '2') throw new Error('unknown form of an own copy');
  const half = secondHalfHeld(privateKey);
  if (!half) throw new SecondHalfMissingError();
  return ownKeyFromHalf(half, ownPublicKey, what);
}
