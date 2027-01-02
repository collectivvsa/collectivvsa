// The keys for the organizers' room and for the Verified chat: one AES-256-GCM key per epoch, made in the
// browser. Every seal and tag is bound to the group, the epoch and which of the two keys it is.
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { exportPublicKey, importPublicKey } from './e2ee';
import { openWithBoth, ownCopyKey, ownCopyKeyFor, sealToBoth, secondHalfFor, secondHalfHeld } from './secondHalf';
import { INVITE_WORDS_EN, INVITE_WORDS_ES } from './inviteWordLists';
import type { InviteLanguage } from './inviteWords';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

export type ChannelKeyKind = 'room' | 'verified';
const label = (initiativeId: string, epoch: number, kind: ChannelKeyKind) => utf8(`cva ${kind} key v1|${initiativeId}|${epoch}`);
const tagData = (initiativeId: string, epoch: number, recipientPublicKey: string, body: string, kind: ChannelKeyKind) =>
  utf8(`cva ${kind} key hand-over v2|${initiativeId}|${epoch}|${recipientPublicKey}|${body}`);
const bothLabel = (initiativeId: string, epoch: number, kind: ChannelKeyKind) => utf8(`cva ${kind} key v3|${initiativeId}|${epoch}`);
const bothTagData = (initiativeId: string, epoch: number, recipientPublicKey: string, kemPublicKey: string, body: string, kind: ChannelKeyKind) =>
  utf8(`cva ${kind} key hand-over v3|${initiativeId}|${epoch}|${recipientPublicKey}|${kemPublicKey}|${body}`);
const ownLabel = (initiativeId: string, epoch: number, ownPublicKey: string, kind: ChannelKeyKind) =>
  utf8(`cva ${kind} key own v1|${initiativeId}|${epoch}|${ownPublicKey}`);

export function newRoomKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

const rawRoomKey = (raw: ArrayBuffer) => crypto.subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);

async function stretch(secret: ArrayBuffer | Uint8Array<ArrayBuffer>, salt: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, as: 'AES-GCM' | 'HMAC'): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    base,
    as === 'AES-GCM' ? { name: 'AES-GCM', length: 256 } : { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    as === 'AES-GCM' ? ['encrypt', 'decrypt'] : ['sign', 'verify'],
  );
}

async function withRaw<T>(key: CryptoKey, apply: (raw: Uint8Array<ArrayBuffer>) => Promise<T>): Promise<T> {
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
  try {
    return await apply(raw);
  } finally {
    raw.fill(0);
  }
}

// A first hand-over's tag key is worked out (HKDF-SHA-256) from an epoch of the group key, which only
// members hold.
export function roomTagKey(groupKey: CryptoKey, initiativeId: string, groupEpoch: number, kind: ChannelKeyKind = 'room'): Promise<CryptoKey> {
  return withRaw(groupKey, (raw) => stretch(raw, new Uint8Array(0), utf8(`cva ${kind} key tag v1|${initiativeId}|${groupEpoch}`), 'HMAC'));
}

// A copy of the Verified chat key for another of the organizers is tagged under a key worked out from the
// room key, which only the organizing team holds.
export function leadTagKey(roomKey: CryptoKey, initiativeId: string, roomEpoch: number): Promise<CryptoKey> {
  return withRaw(roomKey, (raw) => stretch(raw, new Uint8Array(0), utf8(`cva verified key lead tag v1|${initiativeId}|${roomEpoch}`), 'HMAC'));
}

// One of the organizers asks for the Verified chat key with an HMAC proof made under the room key over
// their own public key, which a holder checks under its own copy.
const leadProofKey = (roomKey: CryptoKey, initiativeId: string, roomEpoch: number) =>
  withRaw(roomKey, (raw) => stretch(raw, new Uint8Array(0), utf8(`cva verified key lead request v1|${initiativeId}|${roomEpoch}`), 'HMAC'));
const leadProofData = (initiativeId: string, roomEpoch: number, publicKey: string) =>
  utf8(`cva verified key lead request v1|${initiativeId}|${roomEpoch}|${publicKey}`);

export async function leadRequestProof(roomKey: CryptoKey, initiativeId: string, roomEpoch: number, publicKey: string): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', await leadProofKey(roomKey, initiativeId, roomEpoch), leadProofData(initiativeId, roomEpoch, publicKey))));
}

export async function checkLeadRequestProof(roomKey: CryptoKey, initiativeId: string, roomEpoch: number, publicKey: string, proof: string): Promise<boolean> {
  try {
    return await crypto.subtle.verify('HMAC', await leadProofKey(roomKey, initiativeId, roomEpoch), b64urlDecode(proof), leadProofData(initiativeId, roomEpoch, publicKey));
  } catch {
    return false;
  }
}

// Renewal: an app asks for newer keys with a proof made under an earlier key it holds, and the copy it
// gets is tagged under that same earlier key, which neither the server nor a member outside the team
// holds.
export function renewalTagKey(roomKey: CryptoKey, initiativeId: string, epoch: number, kind: ChannelKeyKind = 'room'): Promise<CryptoKey> {
  return withRaw(roomKey, (raw) => stretch(raw, new Uint8Array(0), utf8(`cva ${kind} key renewal tag v1|${initiativeId}|${epoch}`), 'HMAC'));
}

const proofKey = (roomKey: CryptoKey, initiativeId: string, epoch: number, kind: ChannelKeyKind) =>
  withRaw(roomKey, (raw) => stretch(raw, new Uint8Array(0), utf8(`cva ${kind} key proof v1|${initiativeId}|${epoch}`), 'HMAC'));
const proofData = (initiativeId: string, epoch: number, publicKey: string, kind: ChannelKeyKind) =>
  utf8(`cva ${kind} key request v1|${initiativeId}|${epoch}|${publicKey}`);

export async function roomRequestProof(roomKey: CryptoKey, initiativeId: string, epoch: number, publicKey: string, kind: ChannelKeyKind = 'room'): Promise<string> {
  return b64urlEncode(new Uint8Array(await crypto.subtle.sign('HMAC', await proofKey(roomKey, initiativeId, epoch, kind), proofData(initiativeId, epoch, publicKey, kind))));
}

export async function checkRoomRequestProof(
  roomKey: CryptoKey,
  initiativeId: string,
  epoch: number,
  publicKey: string,
  proof: string,
  kind: ChannelKeyKind = 'room',
): Promise<boolean> {
  try {
    return await crypto.subtle.verify('HMAC', await proofKey(roomKey, initiativeId, epoch, kind), b64urlDecode(proof), proofData(initiativeId, epoch, publicKey, kind));
  } catch {
    return false;
  }
}

// A copy for another person: ephemeral P-256 ECDH with their public key, and ML-KEM if they have a second
// half, HKDF-SHA-256 to an AES-256-GCM key that seals the key, and an HMAC tag under the tag key given.
export async function handOverRoomKey(
  roomKey: CryptoKey,
  recipientPublicKey: string,
  initiativeId: string,
  epoch: number,
  tagKey: CryptoKey,
  kind: ChannelKeyKind = 'room',
): Promise<string> {
  const second = await secondHalfFor(recipientPublicKey);
  if (second) {
    const sent = await withRaw(roomKey, (raw) => sealToBoth(raw, recipientPublicKey, second, bothLabel(initiativeId, epoch, kind)));
    const body = `${sent.ephemeral}.${sent.ciphertext}.${sent.iv}.${sent.sealed}`;
    const tag = await crypto.subtle.sign('HMAC', tagKey, bothTagData(initiativeId, epoch, recipientPublicKey, second.kemPublicKey, body, kind));
    return `v3.${body}.${b64urlEncode(new Uint8Array(tag))}`;
  }
  const ephemeral = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const ephemeralPublic = await exportPublicKey(ephemeral.publicKey);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(recipientPublicKey) }, ephemeral.privateKey, 256);
  const key = await stretch(shared, b64urlDecode(ephemeralPublic), label(initiativeId, epoch, kind), 'AES-GCM');
  const iv = randomBytes(12);
  const sealed = await withRaw(roomKey, async (raw) =>
    new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: label(initiativeId, epoch, kind) }, key, raw)));
  const body = `${ephemeralPublic}.${b64urlEncode(iv)}.${b64urlEncode(sealed)}`;
  const tag = new Uint8Array(await crypto.subtle.sign('HMAC', tagKey, tagData(initiativeId, epoch, recipientPublicKey, body, kind)));
  return `v2.${body}.${b64urlEncode(tag)}`;
}

// A copy is opened only if its tag checks under one of the tag keys given, for this member's own public
// key. Nothing is decrypted otherwise.
export async function openRoomHandOver(
  sealed: string,
  privateKey: CryptoKey,
  ownPublicKey: string,
  initiativeId: string,
  epoch: number,
  tagKeys: readonly CryptoKey[],
  kind: ChannelKeyKind = 'room',
): Promise<CryptoKey> {
  const taggedBy = async (data: Uint8Array<ArrayBuffer>, tag: string) => {
    for (const tagKey of tagKeys) if (await crypto.subtle.verify('HMAC', tagKey, b64urlDecode(tag), data)) return;
    throw new Error('not left by a member of this group');
  };
  if (sealed.startsWith('v3.')) {
    const [, ephemeral, ciphertext, iv3, body3, tag3, extra3] = sealed.split('.');
    if (!ephemeral || !ciphertext || !iv3 || !body3 || !tag3 || extra3 !== undefined) throw new Error('not a copy left for you');
    const half = secondHalfHeld(privateKey);
    if (half) await taggedBy(bothTagData(initiativeId, epoch, ownPublicKey, half.kemPublicKey, `${ephemeral}.${ciphertext}.${iv3}.${body3}`, kind), tag3);
    return rawRoomKey(await openWithBoth({ ephemeral, ciphertext, iv: iv3, sealed: body3 }, privateKey, bothLabel(initiativeId, epoch, kind)));
  }
  const [version, ephemeralPublic, iv, body, tag, extra] = sealed.split('.');
  if (version !== 'v2' || !ephemeralPublic || !iv || !body || !tag || extra !== undefined) throw new Error('not a copy left for you');
  await taggedBy(tagData(initiativeId, epoch, ownPublicKey, `${ephemeralPublic}.${iv}.${body}`, kind), tag);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(ephemeralPublic) }, privateKey, 256);
  const key = await stretch(shared, b64urlDecode(ephemeralPublic), label(initiativeId, epoch, kind), 'AES-GCM');
  return rawRoomKey(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: label(initiativeId, epoch, kind) }, key, b64urlDecode(body)));
}

// A person's own copy, for one with no second half: AES-256-GCM under a key from ECDH of their private
// key with their own public key, which only their private key can compute.
async function ownKey(privateKey: CryptoKey, ownPublicKey: string, info: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(ownPublicKey) }, privateKey, 256);
  return stretch(shared, b64urlDecode(ownPublicKey), info, 'AES-GCM');
}

export async function lockOwnRoomKey(
  roomKey: CryptoKey,
  privateKey: CryptoKey,
  ownPublicKey: string,
  initiativeId: string,
  epoch: number,
  kind: ChannelKeyKind = 'room',
): Promise<string> {
  const what = ownLabel(initiativeId, epoch, ownPublicKey, kind);
  const { form, key } = await ownCopyKey(privateKey, ownPublicKey, what, () => ownKey(privateKey, ownPublicKey, what));
  const iv = randomBytes(12);
  const locked = await withRaw(roomKey, async (raw) => new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, key, raw)));
  return `s${form}.${b64urlEncode(iv)}.${b64urlEncode(locked)}`;
}

export async function openOwnRoomKey(
  locked: string,
  privateKey: CryptoKey,
  ownPublicKey: string,
  initiativeId: string,
  epoch: number,
  kind: ChannelKeyKind = 'room',
): Promise<CryptoKey> {
  const [version, iv, body, extra] = locked.split('.');
  if (!/^s[12]$/.test(version!) || !iv || !body || extra !== undefined) throw new Error('not a copy of your own');
  const what = ownLabel(initiativeId, epoch, ownPublicKey, kind);
  const key = await ownCopyKeyFor(version![1]!, privateKey, ownPublicKey, what, () => ownKey(privateKey, ownPublicKey, what));
  return rawRoomKey(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: what }, key, b64urlDecode(body)));
}

const LIST_BITS = 11;

function wordsFrom(digest: Uint8Array, count: number, language: InviteLanguage): string[] {
  const list = language === 'es' ? INVITE_WORDS_ES : INVITE_WORDS_EN;
  const words: string[] = [];
  for (let w = 0; w < count; w += 1) {
    let n = 0;
    for (let b = 0; b < LIST_BITS; b += 1) {
      const bit = w * LIST_BITS + b;
      n = (n << 1) | ((digest[bit >> 3]! >> (7 - (bit & 7))) & 1);
    }
    words.push(list[n]!);
  }
  return words;
}

export const ROOM_KEY_WORDS = 8;
export const ROOM_KEY_CHECK_WORDS = 3;

// The eight words for a public key (88 bits of a SHA-256 over the group and the key), compared by the two
// people in person or on a call. The receiver's app works them out from its own key.
export async function roomKeyWords(publicKey: string, initiativeId: string, language: InviteLanguage): Promise<string[]> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(`cva room key words v1|${initiativeId}|${publicKey}`)));
  return wordsFrom(digest, ROOM_KEY_WORDS, language);
}

// The three words for the keys handed to one person (33 bits): an HMAC under a key from each epoch over
// the epoch and the receiver's public key, all hashed together, so they show whether the copy came from
// the giver.
export async function checkWordsFor(
  keys: ReadonlyMap<number, CryptoKey>,
  recipientPublicKey: string,
  initiativeId: string,
  language: InviteLanguage,
  kind: ChannelKeyKind = 'room',
): Promise<string[]> {
  if (keys.size === 0) throw new Error('no room key to check');
  const parts: Uint8Array[] = [];
  for (const epoch of [...keys.keys()].sort((a, b) => a - b)) {
    const checkKey = await withRaw(keys.get(epoch)!, (raw) => stretch(raw, new Uint8Array(0), utf8(`cva ${kind} key check v1|${initiativeId}|${epoch}`), 'HMAC'));
    parts.push(new Uint8Array(await crypto.subtle.sign('HMAC', checkKey, utf8(`${epoch}|${recipientPublicKey}`))));
  }
  const joined = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
  }
  return wordsFrom(new Uint8Array(await crypto.subtle.digest('SHA-256', joined)), ROOM_KEY_CHECK_WORDS, language);
}
