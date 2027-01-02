// A private bookmark's name, sealed to its maker's own key so only the maker's app can open it, and bound
// to the group, the maker's public key, the post and its channel.
import { useSyncExternalStore } from 'react';
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { padded, unpadded } from './padding';
import { heldSession, subscribeGroupKeys } from './groupKeyStore';
import { ownSealingKey } from './knownKeys';
import { ownCopyKey, ownCopyKeyFor } from './secondHalf';
import { heldPrivateKey, heldPublicKey } from './memberKeys';
import type { TextChannel } from './postText';

export const OWN_SEALED_BOOKMARK_NAME = /^s[12]\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,343}$/;
const NAME_MAX_BYTES = 80 * 3;

export interface OwnPair {
  privateKey: CryptoKey;
  publicKey: string;
}

// A name converted from the plain history is sealed under a label of its own, so it opens only as history.
const label = (initiativeId: string, ownPublicKey: string, postId: string, channel: TextChannel, history = false) =>
  utf8(`cva own bookmark name v1${history ? ' history' : ''}|${initiativeId}|${ownPublicKey}|${channel}|${postId}`);

// AES-256-GCM under a key only the maker can compute, from their private key or their second half, with
// the name padded to the longest a name can be.
export async function sealOwnBookmarkName(name: string, own: OwnPair, initiativeId: string, postId: string, channel: TextChannel, opts: { history?: true } = {}): Promise<string> {
  const what = label(initiativeId, own.publicKey, postId, channel, opts.history === true);
  const { form, key } = await ownCopyKey(own.privateKey, own.publicKey, what, () => ownSealingKey(own.privateKey, own.publicKey, what));
  const iv = randomBytes(12);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, key, padded(utf8(name), NAME_MAX_BYTES)));
  return `s${form}.${b64urlEncode(iv)}.${b64urlEncode(sealed)}`;
}

export async function openOwnBookmarkName(sealed: string, own: OwnPair, initiativeId: string, postId: string, channel: TextChannel, opts: { history?: true } = {}): Promise<string | null> {
  if (!OWN_SEALED_BOOKMARK_NAME.test(sealed)) return null;
  const [, iv, body] = sealed.split('.');
  try {
    const what = label(initiativeId, own.publicKey, postId, channel, opts.history === true);
    const key = await ownCopyKeyFor(sealed[1]!, own.privateKey, own.publicKey, what, () => ownSealingKey(own.privateKey, own.publicKey, what));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv!), additionalData: what }, key, b64urlDecode(body!));
    const name = unpadded(new Uint8Array(plain));
    return name ? new TextDecoder('utf-8', { fatal: true }).decode(name) : null;
  } catch {
    return null;
  }
}

export function heldOwnPair(initiativeId: string): (OwnPair & { subjectId: string }) | null {
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId) return null;
  const privateKey = heldPrivateKey(initiativeId, held.subjectId);
  const publicKey = heldPublicKey(initiativeId, held.subjectId);
  return privateKey && publicKey ? { privateKey, publicKey, subjectId: held.subjectId } : null;
}

// Opened names are kept in memory only, and dropped whenever the session's keys change.
export type OpenedOwnName = { state: 'pending' } | { state: 'open'; text: string; history?: true } | { state: 'locked' } | { state: 'unreadable' };
const opened = new Map<string, OpenedOwnName>();
const listeners = new Set<() => void>();
let version = 0;
const changed = () => {
  version += 1;
  for (const l of listeners) l();
};
subscribeGroupKeys(() => {
  opened.clear();
  changed();
});

export function openedOwnBookmarkName(sealed: string, initiativeId: string, postId: string, channel: TextChannel): OpenedOwnName {
  const own = heldOwnPair(initiativeId);
  if (!own) return { state: 'locked' };
  const key = JSON.stringify([initiativeId, own.subjectId, own.publicKey, channel, postId, sealed]);
  const known = opened.get(key);
  if (known) return known;
  const pending: OpenedOwnName = { state: 'pending' };
  opened.set(key, pending);
  void (async () => {
    const written = await openOwnBookmarkName(sealed, own, initiativeId, postId, channel);
    if (written !== null) return { state: 'open', text: written } as const;
    const history = await openOwnBookmarkName(sealed, own, initiativeId, postId, channel, { history: true });
    return history !== null ? ({ state: 'open', text: history, history: true } as const) : ({ state: 'unreadable' } as const);
  })().then((result) => {
    if (opened.get(key) !== pending) return;
    opened.set(key, result);
    changed();
  });
  return pending;
}

export function useOwnBookmarkNames(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
}
