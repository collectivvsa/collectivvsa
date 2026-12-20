// The invite words: five words printed on the flyer and carried after the "#" of its QR link. With them a
// newcomer's app proves to members' apps that it saw the invite, before those apps hand it the group key.
import { randomBytes, utf8, b64urlEncode } from './bytes';
import { INVITE_WORDS_EN, INVITE_WORDS_ES } from './inviteWordLists';

export const INVITE_WORD_COUNT = 5;
const LIST_SIZE = 2048;
export const INVITE_ITERATIONS = 600_000;

export const foldWord = (word: string): string => word.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

const EN_INDEX = new Map(INVITE_WORDS_EN.map((w, i) => [foldWord(w), i] as const));
const ES_INDEX = new Map(INVITE_WORDS_ES.map((w, i) => [foldWord(w), i] as const));
export const OVERLAP: ReadonlySet<string> = new Set([...EN_INDEX.keys()].filter((k) => ES_INDEX.has(k)));

// Whether a typed text holds any word from either list, so the join page can stop the words before they are
// sent anywhere: they are never meant to reach a server.
export function namesAnInviteWord(text: string): boolean {
  return text.split(/[\s,.\-_+]+/).filter(Boolean).map(foldWord).some((w) => EN_INDEX.has(w) || ES_INDEX.has(w));
}
const drawable = (i: number) => !OVERLAP.has(foldWord(INVITE_WORDS_EN[i]!)) && !OVERLAP.has(foldWord(INVITE_WORDS_ES[i]!));

// The secret is five positions in a 2,048-word list (55 bits), drawn uniformly. English and Spanish flyers
// print different words for the same positions, and words found in both lists are never drawn.
export function newInviteSecret(): number[] {
  const out: number[] = [];
  while (out.length < INVITE_WORD_COUNT) {
    const bytes = randomBytes(2);
    const n = ((bytes[0]! << 8) | bytes[1]!) & (LIST_SIZE - 1);
    if (drawable(n)) out.push(n);
  }
  return out;
}

export type InviteLanguage = 'en' | 'es';

export function inviteWords(secret: readonly number[], language: InviteLanguage): string[] {
  const list = language === 'es' ? INVITE_WORDS_ES : INVITE_WORDS_EN;
  return secret.map((i) => list[i]!);
}

export function inviteFragment(secret: readonly number[], language: InviteLanguage, signerFingerprint?: string | null): string {
  const words = inviteWords(secret, language).map(foldWord).join('-');
  return signerFingerprint && FINGERPRINT.test(signerFingerprint) ? `${words}${SIGNER_MARK}${signerFingerprint}` : words;
}

// A link can also carry, after a "~", the fingerprint of the signing key of whoever on the organizing team
// made the flyer, so the app can take that person as checked.
const SIGNER_MARK = '~';
const FINGERPRINT = /^[A-Za-z0-9_-]{22}$/;

export function signerInFragment(text: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  const at = decoded.indexOf(SIGNER_MARK);
  if (at < 0) return null;
  const fingerprint = decoded.slice(at + SIGNER_MARK.length);
  return FINGERPRINT.test(fingerprint) ? fingerprint : null;
}

export function parseInviteWords(text: string): number[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  const words = decoded.replace(/^#/, '').split(SIGNER_MARK)[0]!.split(/[\s,.\-_+]+/).filter(Boolean).map(foldWord);
  if (words.length !== INVITE_WORD_COUNT) return null;
  for (const index of [EN_INDEX, ES_INDEX]) {
    const positions = words.map((w) => index.get(w));
    if (positions.every((p) => p !== undefined)) return positions as number[];
  }
  return null;
}

export const inviteSecretText = (secret: readonly number[]): string => secret.join('.');

// The text locked under each epoch: the words' secret, and a mark when the group was created with sealed
// messages on. The server cannot change it without the group key.
const CREATED_SEALED = 'created-sealed';

export const inviteLockText = (secret: readonly number[], createdSealed: boolean): string =>
  createdSealed ? `${inviteSecretText(secret)}|${CREATED_SEALED}` : inviteSecretText(secret);

export const lockTextSaysCreatedSealed = (text: string): boolean => text.split('|').slice(1).includes(CREATED_SEALED);

export function inviteSecretFromText(text: string): number[] | null {
  const parts = text.split('|')[0]!.split('.').map(Number);
  return parts.length === INVITE_WORD_COUNT && parts.every((p) => Number.isInteger(p) && p >= 0 && p < LIST_SIZE) ? parts : null;
}

// The proof key: PBKDF2-SHA-256 with 600,000 rounds over the words, salted with the group's id, used as an
// HMAC-SHA-256 key.
export async function inviteProofKey(secret: readonly number[], initiativeId: string, iterations = INVITE_ITERATIONS): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', utf8(`cva invite words v1|${inviteSecretText(secret)}`), 'PBKDF2', false, ['deriveBits']);
  const stretched = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: utf8(`cva invite salt v1|${initiativeId}`), iterations },
    material,
    256,
  );
  return crypto.subtle.importKey('raw', stretched, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

// The newcomer's proof: an HMAC over the group and the public key the group key will be sealed to.
// Members' apps check it with the browser's own verify.
export async function inviteProof(key: CryptoKey, initiativeId: string, publicKey: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', key, utf8(`cva invite proof v1|${initiativeId}|${publicKey}`));
  return b64urlEncode(new Uint8Array(mac));
}

export async function checkInviteProof(key: CryptoKey, initiativeId: string, publicKey: string, proof: string): Promise<boolean> {
  let mac: Uint8Array<ArrayBuffer>;
  try {
    mac = Uint8Array.from(atob(proof.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (proof.length % 4)) % 4)), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  return crypto.subtle.verify('HMAC', key, mac, utf8(`cva invite proof v1|${initiativeId}|${publicKey}`));
}
