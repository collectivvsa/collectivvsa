// Seals and opens what members write, in the browser, with AES-256-GCM under an epoch's key: the group
// key, or the organizers' room or Verified chat key in those channels. The additional data binds the text
// to its group, purpose, channel, author and place.
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { bucketFor, padded, unpadded } from './padding';
import { extractMentionHandles } from '../lib/mentionHandles';
import { usernameHash } from './usernameHash';

export type TextPurpose =
  | 'post' | 'poll-question' | 'poll-option' | 'reason' | 'strike-details' | 'meeting-details' | 'area-name' | 'test-action' | 'shift-note'
  | 'bookmark-name' | 'document-title' | 'document-body' | 'document-suggestion' | 'document-base' | 'document-note'
  | 'initiative-description' | 'username' | 'team-message'
  | 'record-reason' | 'record-summary'
  | 'blocklist-label'
  | 'post-label';
export type TextChannel = 'all' | 'leads' | 'verified';
export interface TextBinding {
  author: string;
  parent: string | null;
  place: string;
  history?: string;
}
export const NO_BINDING: TextBinding = { author: '', parent: '', place: '' };
export const HISTORY_FIELD: TextBinding = { ...NO_BINDING, history: '' };
export interface TextContext {
  initiativeId: string;
  purpose: TextPurpose;
  channel: TextChannel;
  binding?: TextBinding;
  maxChars?: number;
}

// Padding sizes: a field of up to 500 characters is padded to its limit, a longer one to a power of two
// from 256 bytes, never past its limit.
export const WORDS_MAX_BYTES: Readonly<Record<TextPurpose, number>> = {
  post: 5000 * 3, 'poll-question': 500 * 3, 'poll-option': 100 * 3, reason: 2000 * 3,
  'strike-details': 2000 * 3, 'meeting-details': 300 * 3, 'area-name': 60 * 3, 'test-action': 200 * 3, 'shift-note': 100 * 3,
  'bookmark-name': 80 * 3, 'document-title': 200 * 3, 'document-body': 100_000 * 3, 'document-suggestion': 100_000 * 3,
  'document-base': 100_000 * 3, 'document-note': 2000 * 3, 'initiative-description': 2000 * 3, username: 22 + 1 + 32 * 3,
  'team-message': 2000 * 3, 'record-reason': 2000 * 3, 'record-summary': 2000 * 3, 'blocklist-label': 80 * 3, 'post-label': 10 * 3,
};
export const SHORT_FIELD_BYTES = 500 * 3;
export const SMALLEST_BUCKET = 256;

export function paddedLength(context: Pick<TextContext, 'purpose' | 'maxChars'>, length: number): number {
  const max = context.maxChars !== undefined ? context.maxChars * 3 : WORDS_MAX_BYTES[context.purpose];
  return max <= SHORT_FIELD_BYTES ? Math.max(max, length) : bucketFor(length, SMALLEST_BUCKET, max);
}

export const SEALED_TEXT = /^e2\.[1-9][0-9]{0,8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;

const FRANKING_KEY_BYTES = 32;
const PARENT_MAX_BYTES = 36;

// The additional data: group, epoch, purpose, channel, author, place, and a date for re-sealed history. A
// part holding the separator is refused, so one label cannot read as another.
export const textLabel = (context: TextContext, epoch: number): string => {
  const b = context.binding ?? NO_BINDING;
  const parts = [context.initiativeId, context.purpose, context.channel, b.author, b.place, ...(b.history === undefined ? [] : [b.history])];
  if (parts.some((p) => String(p).includes('|'))) throw new Error('a sealed text cannot be bound to that');
  const label = `cva text v3|${context.initiativeId}|${epoch}|${context.purpose}|${context.channel}|${b.author}|${b.place}`;
  return b.history === undefined ? label : `${label}|history|${b.history}`;
};

// The franking tag: HMAC-SHA-256 under a random 32-byte key sealed inside the text, over the additional
// data and the words. A message's tag is sent beside it, and a member who reports the words sends the key.
export async function frankingTag(frankingKey: Uint8Array<ArrayBuffer>, label: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', frankingKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, utf8(`cva frank v1|${label}|${text}`));
  return b64urlEncode(new Uint8Array(mac));
}

// Seals under the newest of the keys given, with a fresh 12-byte IV: the franking key, the parent post and
// the padded words. Only the epoch and the IV are in the clear. With no key it throws, so nothing is sent
// unsealed.
export async function sealTextFranked(
  keys: ReadonlyMap<number, CryptoKey>,
  context: TextContext,
  text: string,
): Promise<{ sealed: string; frankingTag: string }> {
  const { sealed, frankingTag: tag } = await sealTextDisclosingKey(keys, context, text);
  return { sealed, frankingTag: tag };
}

// Also returns the franking key, for re-sealing a group's plain history, where the server checks the tag
// against the plain text it already holds.
export async function sealTextDisclosingKey(
  keys: ReadonlyMap<number, CryptoKey>,
  context: TextContext,
  text: string,
): Promise<{ sealed: string; frankingTag: string; frankingKey: string }> {
  if (keys.size === 0) throw new Error('no group key to seal with');
  const parent = utf8(context.binding?.parent ?? '');
  if (parent.length > PARENT_MAX_BYTES) throw new Error('a parent longer than a post id');
  const epoch = Math.max(...keys.keys());
  const iv = randomBytes(12);
  const franking = randomBytes(FRANKING_KEY_BYTES);
  const words = padded(utf8(text), paddedLength(context, utf8(text).length));
  const plain = new Uint8Array(FRANKING_KEY_BYTES + 1 + parent.length + words.length);
  plain.set(franking, 0);
  plain[FRANKING_KEY_BYTES] = parent.length;
  plain.set(parent, FRANKING_KEY_BYTES + 1);
  plain.set(words, FRANKING_KEY_BYTES + 1 + parent.length);
  const label = textLabel(context, epoch);
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(label) }, keys.get(epoch)!, plain);
  return {
    sealed: `e2.${epoch}.${b64urlEncode(iv)}.${b64urlEncode(new Uint8Array(sealed))}`,
    frankingTag: await frankingTag(franking, label, text),
    frankingKey: b64urlEncode(franking),
  };
}

export async function sealText(keys: ReadonlyMap<number, CryptoKey>, context: TextContext, text: string): Promise<string> {
  return (await sealTextFranked(keys, context, text)).sealed;
}

// A message is sent sealed, with the @names it mentions sent as their username hashes, never as names.
export async function sealMessage(
  keys: ReadonlyMap<number, CryptoKey>,
  context: TextContext,
  text: string,
): Promise<{ contentSealed: string; mentions: string[]; frankingTag: string }> {
  const { sealed, frankingTag: tag } = await sealTextFranked(keys, context, text);
  const mentions = await Promise.all(extractMentionHandles(text).map((name) => usernameHash(context.initiativeId, name)));
  return { contentSealed: sealed, mentions, frankingTag: tag };
}

export type OpenedText =
  | { ok: true; text: string; frankingKey: string; parent: string }
  | { ok: false; reason: 'locked' | 'unreadable' };

// A text opens only with its epoch's key, the same additional data, the parent the screen shows (if any),
// valid padding and, where given, a matching franking tag. Otherwise it reads as locked (no key yet) or
// unreadable.
export async function openText(
  keys: ReadonlyMap<number, CryptoKey>,
  context: TextContext,
  sealed: string,
  expectedTag?: string,
): Promise<OpenedText> {
  if (!SEALED_TEXT.test(sealed)) return { ok: false, reason: 'unreadable' };
  const [, epochText, iv, body] = sealed.split('.');
  const epoch = Number(epochText);
  const key = keys.get(epoch);
  if (!key) return { ok: false, reason: 'locked' };
  try {
    const plain = new Uint8Array(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv!), additionalData: utf8(textLabel(context, epoch)) }, key, b64urlDecode(body!)),
    );
    if (plain.length < FRANKING_KEY_BYTES + 1) return { ok: false, reason: 'unreadable' };
    const parentLength = plain[FRANKING_KEY_BYTES]!;
    const wordsAt = FRANKING_KEY_BYTES + 1 + parentLength;
    if (parentLength > PARENT_MAX_BYTES || plain.length < wordsAt) return { ok: false, reason: 'unreadable' };
    const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const parent = decode(plain.subarray(FRANKING_KEY_BYTES + 1, wordsAt));
    const shownParent = (context.binding ?? NO_BINDING).parent;
    if (shownParent !== null && shownParent !== parent) return { ok: false, reason: 'unreadable' };
    const words = unpadded(plain.subarray(wordsAt));
    if (!words) return { ok: false, reason: 'unreadable' };
    const text = decode(words);
    if (expectedTag !== undefined && (await frankingTag(plain.slice(0, FRANKING_KEY_BYTES), textLabel(context, epoch), text)) !== expectedTag) {
      return { ok: false, reason: 'unreadable' };
    }
    return { ok: true, text, frankingKey: b64urlEncode(plain.subarray(0, FRANKING_KEY_BYTES)), parent };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}

export function sealedLengthFor(maxCharacters: number): number {
  const bytes = maxCharacters * 3 + 1 + FRANKING_KEY_BYTES + 1 + PARENT_MAX_BYTES + 16;
  return 'e2.'.length + 9 + 1 + 16 + 1 + Math.ceil((bytes * 4) / 3);
}

export const FRANKING_VALUE = /^[A-Za-z0-9_-]{43}$/;
