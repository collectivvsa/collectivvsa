// Opens sealed texts for the screen and keeps the results in memory only, for the member and group whose
// keys opened them. All of it is dropped once the held keys belong to anyone else, or to nobody.
import { useSyncExternalStore } from 'react';
import { heldSession, subscribeGroupKeys } from './groupKeyStore';
import { HISTORY_FIELD, NO_BINDING, openText, type TextBinding, type TextChannel, type TextPurpose } from './postText';
import { postWords } from './postBinding';
import { heldRoomKeys, subscribeRoomKeys } from './roomKeyStore';
import { heldVerifiedKeys, subscribeVerifiedKeys } from './verifiedKeyStore';

export type Opened =
  | { state: 'pending' }
  | { state: 'open'; text: string; frankingKey?: string; parent?: string; history?: true }
  | { state: 'locked' }
  | { state: 'unreadable' };

let owner: string | null = null;
const opened = new Map<string, Opened>();
let version = 0;
const listeners = new Set<() => void>();

const ownerOf = (session: ReturnType<typeof heldSession>) => (session ? `${session.initiativeId}|${session.subjectId}` : null);

export const REDRAW_BATCH_MS = 50;
let redrawTimer: ReturnType<typeof setTimeout> | null = null;
function redraw(): void {
  if (redrawTimer !== null) return;
  redrawTimer = setTimeout(() => {
    redrawTimer = null;
    version += 1;
    for (const listener of listeners) listener();
  }, REDRAW_BATCH_MS);
}

// At most 2,000 opened texts are kept, the least recently asked going first.
export const OPENED_TEXTS_KEPT = 2000;
export function openedTextsKept(): number {
  return opened.size;
}
function keep(key: string, value: Opened): void {
  opened.delete(key);
  opened.set(key, value);
  if (opened.size <= OPENED_TEXTS_KEPT) return;
  for (const oldest of opened.keys()) {
    if (opened.size <= OPENED_TEXTS_KEPT) break;
    opened.delete(oldest);
  }
}

// When the keys change hands, every opened text is dropped. New keys for the same member retry what was
// locked.
subscribeGroupKeys(() => {
  const now = ownerOf(heldSession());
  if (now !== owner) {
    opened.clear();
    owner = now;
  } else {
    for (const [key, result] of opened) if (result.state === 'locked' || result.state === 'pending') opened.delete(key);
  }
  redraw();
});

const retryLocked = () => {
  for (const [key, result] of opened) if (result.state === 'locked' || result.state === 'pending') opened.delete(key);
  redraw();
};
subscribeRoomKeys(retryLocked);
subscribeVerifiedKeys(retryLocked);

export function subscribeOpenedTexts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOpenedTexts(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
}

// The one way a post's words are opened: for their purpose, under the author and thread shown, in their
// channel, and checked against their franking tag.
export function openedPostWords(
  post: Parameters<typeof postWords>[0] & { content?: string | null; frankingTag?: string | null; audience?: TextChannel },
): Opened {
  const { purpose, binding } = postWords(post);
  return openedText(post.content ?? '', purpose, binding, post.frankingTag ?? '', post.audience ?? 'all');
}

// One of the group's own fields: opened as written, or else only as history the organizers' apps
// re-sealed, which the screen is told.
export function openedFieldText(sealed: string, purpose: TextPurpose, channel: TextChannel = 'all', base: TextBinding = NO_BINDING): Opened {
  const asWritten = openedText(sealed, purpose, base, undefined, channel);
  if (asWritten.state !== 'unreadable') return asWritten;
  const asHistory = openedText(sealed, purpose, { ...base, history: HISTORY_FIELD.history }, undefined, channel);
  if (asHistory.state === 'open') return { ...asHistory, history: true };
  if (base.place !== '' && asHistory.state !== 'pending') {
    const placeless = openedText(sealed, purpose, { ...base, place: '', history: HISTORY_FIELD.history }, undefined, channel);
    if (placeless.state === 'open') return { ...placeless, history: true };
    if (placeless.state === 'pending') return placeless;
  }
  return asHistory.state === 'pending' ? asHistory : asWritten;
}

// Each channel opens with its own keys: the group keys for the feed, the room keys for the organizers'
// room, and the Verified chat keys for that chat. Without them a text reads as locked.
export function openedText(
  sealed: string,
  purpose: TextPurpose,
  binding: TextBinding = NO_BINDING,
  frankingTag?: string,
  channel: TextChannel = 'all',
): Opened {
  const session = heldSession();
  const holder = ownerOf(session);
  if (holder !== owner) {
    opened.clear();
    owner = holder;
  }
  const key = JSON.stringify([channel, purpose, binding.author, binding.parent, binding.place, binding.history ?? null, frankingTag ?? null, sealed]);
  const known = opened.get(key);
  if (known) {
    if (known.state !== 'pending') keep(key, known);
    return known;
  }
  const keys = !session
    ? null
    : channel === 'all'
      ? session.keys
      : channel === 'leads' ? heldRoomKeys(session.initiativeId, session.subjectId) : heldVerifiedKeys(session.initiativeId, session.subjectId);
  if (!session || !keys || keys.size === 0) {
    const locked: Opened = { state: 'locked' };
    keep(key, locked);
    return locked;
  }
  const pending: Opened = { state: 'pending' };
  keep(key, pending);
  void openText(keys, { initiativeId: session.initiativeId, purpose, channel, binding }, sealed, frankingTag).then((result) => {
    if (owner !== holder || opened.get(key) !== pending) return;
    opened.set(key, result.ok ? { state: 'open', text: result.text, frankingKey: result.frankingKey, parent: result.parent } : { state: result.reason });
    redraw();
  });
  return pending;
}
