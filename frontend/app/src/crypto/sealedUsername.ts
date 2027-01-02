// A member's username, sealed in their own browser as two copies for the server to keep: one under the
// group key for members' apps to show, and one sealed to the member's own key so only they can open it.
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { ownSealingKey } from './knownKeys';
import { ownCopyKey, ownCopyKeyFor } from './secondHalf';
import { openText, sealText, type TextContext } from './postText';
import { padded, unpadded } from './padding';

const NAME_MAX_BYTES = 32 * 3;

// The group copy is sealed like a message, for the purpose "username" and bound to the member's public
// handle, so a copy moved onto another member's row does not open.
const groupContext = (initiativeId: string, handle: string): TextContext => ({
  initiativeId,
  purpose: 'username',
  channel: 'all',
  binding: { author: `@${handle}`, parent: '', place: '' },
});

// Inside the group copy, before the name: the fingerprint of the key that sealed it, which readers compare
// with the key they remember for that handle.
export function nameForGroupWords(fingerprint: string, name: string): string {
  return `${fingerprint}~${name}`;
}

export function nameAndKey(words: string): { fingerprint: string; name: string } | null {
  const match = /^([A-Za-z0-9_-]{22})~([\s\S]+)$/.exec(words);
  return match ? { fingerprint: match[1]!, name: match[2]! } : null;
}

export function sealNameForGroup(keys: ReadonlyMap<number, CryptoKey>, initiativeId: string, handle: string, name: string, fingerprint: string): Promise<string> {
  return sealText(keys, groupContext(initiativeId, handle), nameForGroupWords(fingerprint, name));
}

export async function openNameForGroup(
  keys: ReadonlyMap<number, CryptoKey>,
  initiativeId: string,
  handle: string,
  sealed: string,
): Promise<{ fingerprint: string; name: string } | null> {
  const opened = await openText(keys, groupContext(initiativeId, handle), sealed);
  return opened.ok ? nameAndKey(opened.text) : null;
}

export function sealedEpochOf(sealed: string | null): number | null {
  const match = sealed ? /^e2\.([1-9][0-9]{0,8})\./.exec(sealed) : null;
  return match ? Number(match[1]) : null;
}

export const SELF_SEALED_NAME = /^s[12]\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,152}$/;

const selfLabel = (initiativeId: string, ownPublicKey: string) => utf8(`cva own name v1|${initiativeId}|${ownPublicKey}`);

// The member's own copy: AES-256-GCM under a key only they can compute, from their private key or their
// second half, padded to the longest name so its length says nothing of the name's.
export async function sealNameForSelf(name: string, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string): Promise<string> {
  const what = selfLabel(initiativeId, ownPublicKey);
  const { form, key } = await ownCopyKey(privateKey, ownPublicKey, what, () => ownSealingKey(privateKey, ownPublicKey, what));
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, key, padded(utf8(name), NAME_MAX_BYTES)));
  return `s${form}.${b64urlEncode(iv)}.${b64urlEncode(sealed)}`;
}

export async function openNameForSelf(sealed: string, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string): Promise<string | null> {
  if (!SELF_SEALED_NAME.test(sealed)) return null;
  const [, iv, body] = sealed.split('.');
  try {
    const what = selfLabel(initiativeId, ownPublicKey);
    const key = await ownCopyKeyFor(sealed[1]!, privateKey, ownPublicKey, what, () => ownSealingKey(privateKey, ownPublicKey, what));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv!), additionalData: what }, key, b64urlDecode(body!));
    const name = unpadded(new Uint8Array(plain));
    return name ? new TextDecoder('utf-8', { fatal: true }).decode(name) : null;
  } catch {
    return null;
  }
}
