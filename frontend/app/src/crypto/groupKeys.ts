// The group key: one AES-256-GCM key per epoch, made in a member's browser, and the two ways it is sealed:
// to a newcomer's public key, or as a member's own copy. Each seal is bound to the group and the epoch.
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { exportPublicKey, importPublicKey } from './e2ee';
import { onSessionEnd } from './sessionEnd';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const label = (initiativeId: string, epoch: number) => utf8(`cva group key v1|${initiativeId}|${epoch}`);
const tagData = (initiativeId: string, epoch: number, recipientPublicKey: string, body: string) =>
  utf8(`cva group key hand-over v2|${initiativeId}|${epoch}|${recipientPublicKey}|${body}`);

export function newGroupKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

async function sealingKey(shared: ArrayBuffer, ephemeralPublic: string, initiativeId: string, epoch: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: b64urlDecode(ephemeralPublic), info: label(initiativeId, epoch) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const rawGroupKey = (raw: ArrayBuffer) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

// A hand-over to a newcomer: ephemeral P-256 ECDH with their public key, HKDF-SHA-256 to an AES-256-GCM
// key that seals the group key, and an HMAC-SHA-256 tag under the invite words' key over the group, the
// epoch, the newcomer's public key and the sealed bytes.
export async function handOverGroupKey(
  groupKey: CryptoKey,
  recipientPublicKey: string,
  initiativeId: string,
  epoch: number,
  wordsKey: CryptoKey,
): Promise<string> {
  const ephemeral = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const ephemeralPublic = await exportPublicKey(ephemeral.publicKey);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(recipientPublicKey) }, ephemeral.privateKey, 256);
  const key = await sealingKey(shared, ephemeralPublic, initiativeId, epoch);
  const iv = randomBytes(12);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', groupKey));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(initiativeId, epoch) }, key, raw));
  raw.fill(0);
  const body = `${ephemeralPublic}.${b64urlEncode(iv)}.${b64urlEncode(sealed)}`;
  const tag = new Uint8Array(await crypto.subtle.sign('HMAC', wordsKey, tagData(initiativeId, epoch, recipientPublicKey, body)));
  return `v2.${body}.${b64urlEncode(tag)}`;
}

// A hand-over is opened only after its tag checks against the invite words this member entered, for their
// own public key. Otherwise nothing is decrypted.
export async function openHandedOver(
  sealed: string,
  privateKey: CryptoKey,
  ownPublicKey: string,
  initiativeId: string,
  epoch: number,
  wordsKey: CryptoKey,
): Promise<CryptoKey> {
  const [version, ephemeralPublic, iv, body, tag, extra] = sealed.split('.');
  if (version !== 'v2' || !ephemeralPublic || !iv || !body || !tag || extra !== undefined) throw new Error('not a hand-over');
  const made = await crypto.subtle.verify('HMAC', wordsKey, b64urlDecode(tag), tagData(initiativeId, epoch, ownPublicKey, `${ephemeralPublic}.${iv}.${body}`));
  if (!made) throw new Error('not handed over by someone with the invite words');
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(ephemeralPublic) }, privateKey, 256);
  const key = await sealingKey(shared, ephemeralPublic, initiativeId, epoch);
  return rawGroupKey(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: label(initiativeId, epoch) }, key, b64urlDecode(body)),
  );
}

// A member's own copy: AES-256-GCM under a key from ECDH of their private key with their own public key,
// which only their private key can compute. The app keeps the group keys it trusts this way.
let ownSecrets = new WeakMap<CryptoKey, Map<string, Promise<CryptoKey>>>();
onSessionEnd(() => {
  ownSecrets = new WeakMap();
});

function ownSecret(privateKey: CryptoKey, ownPublicKey: string): Promise<CryptoKey> {
  const forKey = ownSecrets.get(privateKey) ?? new Map<string, Promise<CryptoKey>>();
  ownSecrets.set(privateKey, forKey);
  const held = forKey.get(ownPublicKey);
  if (held) return held;
  const made = (async () => {
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(ownPublicKey) }, privateKey, 256);
    return crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  })();
  forKey.set(ownPublicKey, made);
  made.catch(() => {
    if (forKey.get(ownPublicKey) === made) forKey.delete(ownPublicKey);
  });
  return made;
}

async function ownKey(privateKey: CryptoKey, ownPublicKey: string, info: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await ownSecret(privateKey, ownPublicKey);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: b64urlDecode(ownPublicKey), info },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function lockOwn(plain: Uint8Array<ArrayBuffer>, privateKey: CryptoKey, ownPublicKey: string, what: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await ownKey(privateKey, ownPublicKey, what);
  const iv = randomBytes(12);
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, key, plain));
  return `s1.${b64urlEncode(iv)}.${b64urlEncode(locked)}`;
}

async function openOwn(locked: string, privateKey: CryptoKey, ownPublicKey: string, what: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const [version, iv, body, extra] = locked.split('.');
  if (version !== 's1' || !iv || !body || extra !== undefined) throw new Error('not a copy of your own');
  const key = await ownKey(privateKey, ownPublicKey, what);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: what }, key, b64urlDecode(body));
}

const ownGroupKeyLabel = (initiativeId: string, epoch: number, ownPublicKey: string) =>
  utf8(`cva group key own v1|${initiativeId}|${epoch}|${ownPublicKey}`);
const ownWordsLabel = (initiativeId: string, ownPublicKey: string) => utf8(`cva invite words own v1|${initiativeId}|${ownPublicKey}`);

export async function lockOwnGroupKey(groupKey: CryptoKey, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string, epoch: number): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', groupKey));
  try {
    return await lockOwn(raw, privateKey, ownPublicKey, ownGroupKeyLabel(initiativeId, epoch, ownPublicKey));
  } finally {
    raw.fill(0);
  }
}

export async function openOwnGroupKey(locked: string, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string, epoch: number): Promise<CryptoKey> {
  return rawGroupKey(await openOwn(locked, privateKey, ownPublicKey, ownGroupKeyLabel(initiativeId, epoch, ownPublicKey)));
}

// The invite words a newcomer entered are sealed to their own key the same way, so the hand-over can be
// checked later on any device.
export function lockOwnWords(secretText: string, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string): Promise<string> {
  return lockOwn(utf8(secretText), privateKey, ownPublicKey, ownWordsLabel(initiativeId, ownPublicKey));
}

export async function openOwnWords(locked: string, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string): Promise<string> {
  return new TextDecoder().decode(await openOwn(locked, privateKey, ownPublicKey, ownWordsLabel(initiativeId, ownPublicKey)));
}

// The invite words' secret, sealed with AES-256-GCM under the group key, so members' apps can check a
// newcomer's proof.
const secretLabel = (initiativeId: string, epoch: number) => utf8(`cva invite secret v1|${initiativeId}|${epoch}`);

export async function lockInviteSecret(groupKey: CryptoKey, secretText: string, initiativeId: string, epoch: number): Promise<string> {
  const iv = randomBytes(12);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: secretLabel(initiativeId, epoch) }, groupKey, utf8(secretText));
  return `v1.${b64urlEncode(iv)}.${b64urlEncode(new Uint8Array(sealed))}`;
}

export async function openInviteSecret(groupKey: CryptoKey, locked: string, initiativeId: string, epoch: number): Promise<string> {
  const [version, iv, body, extra] = locked.split('.');
  if (version !== 'v1' || !iv || !body || extra !== undefined) throw new Error('unknown locked secret format');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: secretLabel(initiativeId, epoch) }, groupKey, b64urlDecode(body));
  return new TextDecoder().decode(plain);
}
