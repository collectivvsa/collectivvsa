// Members' names, opened and checked for the screen. A sealed name is shown only if it opens under the
// member's handle, names the key remembered for that handle, follows the username rule, and hashes to the
// hash the server served with it.
import { onSessionEnd } from './sessionEnd';
import { useSyncExternalStore } from 'react';
import { heldSession, subscribeGroupKeys } from './groupKeyStore';
import { openedText, subscribeOpenedTexts, useOpenedTexts } from './openedTexts';
import { NAME_RULE, usernameHash } from './usernameHash';
import { heldPrivateKey, heldPublicKey } from './memberKeys';
import { nameAndKey, openNameForSelf } from './sealedUsername';
import { keyStatus, subscribeKnownKeys, wouldBeChanged } from './knownKeys';
import type { SealedName } from '../api/types';

export type OpenedName =
  | { state: 'pending' }
  | { state: 'verified'; name: string }
  | { state: 'unverified' }
  | { state: 'locked' }
  | { state: 'none' };

let owner: string | null = null;
const checked = new Map<string, boolean | 'pending'>();
let version = 0;
const listeners = new Set<() => void>();
let redrawTimer: ReturnType<typeof setTimeout> | null = null;
let lastProgressAt = 0;
const redraw = () => {
  lastProgressAt = Date.now();
  if (redrawTimer !== null) return;
  redrawTimer = setTimeout(() => {
    redrawTimer = null;
    version += 1;
    for (const listener of listeners) listener();
  }, 50);
};
const ownerOf = (s: ReturnType<typeof heldSession>) => (s ? `${s.initiativeId}|${s.subjectId}` : null);
subscribeKnownKeys(redraw);
subscribeGroupKeys(() => {
  const now = ownerOf(heldSession());
  if (now !== owner) {
    checked.clear();
    owner = now;
  }
  redraw();
});

export function useOpenedNames(): number {
  useOpenedTexts();
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
}

// The checks, in order: open under the handle, compare the sealing key's fingerprint with the one
// remembered for it, apply the name rule, then compare the name's hash with the one served.
export function openedName(person: { handle: string; sealed?: string | null; hash?: string | null }): OpenedName {
  if (!person.sealed || !person.hash) return { state: 'none' };
  const session = heldSession();
  const holder = ownerOf(session);
  if (holder !== owner) {
    checked.clear();
    owner = holder;
  }
  const opened = openedText(person.sealed, 'username', { author: `@${person.handle}`, parent: '', place: '' });
  if (opened.state === 'pending') return { state: 'pending' };
  if (opened.state === 'locked') return { state: 'locked' };
  if (opened.state === 'unreadable' || !session) return { state: 'unverified' };
  const words = nameAndKey(opened.text);
  if (!words) return { state: 'unverified' };
  const status = keyStatus(session.initiativeId, session.subjectId, person.handle, words.fingerprint);
  if (status === 'unknown') return { state: 'pending' };
  if (status === 'changed') return { state: 'unverified' };
  const name = words.name;
  if (!NAME_RULE.test(name)) return { state: 'unverified' };
  const key = JSON.stringify([person.handle, person.sealed, person.hash]);
  const known = checked.get(key);
  if (known === true) return { state: 'verified', name };
  if (known === false) return { state: 'unverified' };
  if (known === undefined) {
    checked.set(key, 'pending');
    const { initiativeId } = session;
    void usernameHash(initiativeId, name).then((hash) => {
      if (owner !== holder || checked.get(key) !== 'pending') return;
      checked.set(key, hash === person.hash);
      redraw();
    });
  }
  return { state: 'pending' };
}

// A screen names whose name it shows, and a name carrying another handle is not shown as theirs. For acts
// the server records, there is no handle to check a name against.
export const ON_RECORD = null;

function theirs<T extends { handle: string }>(person: T | null | undefined, handle: string | null): T | null {
  return person && (handle === null || person.handle === handle) ? person : null;
}

// The name a screen shows: the sealed name when it is theirs, opens and checks, and otherwise none, so the
// screen shows the handle. A readable name the server sends is not shown here.
export function shownName(
  person: { handle: string; sealed?: string | null; hash?: string | null } | null | undefined,
  _readable: string | null,
  handle: string | null,
): string | null {
  const own = theirs(person, handle);
  const opened = own ? openedName(own) : null;
  return opened?.state === 'verified' ? opened.name : null;
}

// For a search over many names: the name as it opened, before its hash is checked, and the state of the
// check for the few the search is about to show. A name is shown only once its check holds.
export function nameBeforeCheck(person: { handle: string; sealed?: string | null; hash?: string | null } | null | undefined, handle: string): string | null {
  const own = theirs(person, handle);
  if (!own?.sealed || !own.hash) return null;
  const session = heldSession();
  if (!session) return null;
  const opened = openedText(own.sealed, 'username', { author: `@${own.handle}`, parent: '', place: '' });
  if (opened.state !== 'open') return null;
  const words = nameAndKey(opened.text);
  if (!words || !NAME_RULE.test(words.name)) return null;
  return keyStatus(session.initiativeId, session.subjectId, own.handle, words.fingerprint) === 'known' ? words.name : null;
}
export function nameCheck(person: { handle: string; sealed?: string | null; hash?: string | null } | null | undefined, handle: string): OpenedName {
  const own = theirs(person, handle);
  return own ? openedName(own) : { state: 'none' };
}

// The fingerprint a member's name names when it differs from the key remembered for their handle, for the
// key-change notice. Nothing is recorded.
export function nameKeyChange(person: { handle: string; sealed?: string | null; hash?: string | null } | null | undefined, handle: string): string | null {
  const own = theirs(person, handle);
  if (!own?.sealed || !own.hash) return null;
  const session = heldSession();
  if (!session) return null;
  const opened = openedText(own.sealed, 'username', { author: `@${own.handle}`, parent: '', place: '' });
  if (opened.state !== 'open') return null;
  const words = nameAndKey(opened.text);
  if (!words) return null;
  return wouldBeChanged(session.initiativeId, session.subjectId, own.handle, words.fingerprint) === true ? words.fingerprint : null;
}

function subscribeShownNames(listener: () => void): () => void {
  listeners.add(listener);
  const untext = subscribeOpenedTexts(listener);
  return () => {
    listeners.delete(listener);
    untext();
  };
}

export function useShownName(
  person: { handle: string; sealed?: string | null; hash?: string | null } | null | undefined,
  readable: string | null,
  handle: string | null,
): string | null {
  return useSyncExternalStore(subscribeShownNames, () => shownName(person, readable, handle));
}

const OPENING = Symbol('opening');
const ownOpened = new Map<string, string | null | typeof OPENING>();
// Every session's end forgets the opened own names and the checks of others' names.
onSessionEnd(() => {
  ownOpened.clear();
  checked.clear();
  owner = null;
  redraw();
});

// The member's own name: a readable one when the server sends it, else their own sealed copy if it follows
// the rule and hashes to the hash served, else the group copy once it checks.
export function ownName(
  self: { handle: string; username?: string | null; name?: SealedName | null; nameSelf?: string | null; nameHash?: string | null } | null | undefined,
  initiativeId: string,
  subjectId: string | null,
): string | null {
  if (!self) return null;
  if (self.username) return self.username;
  if (self.nameSelf && self.nameHash && subjectId) {
    const key = JSON.stringify([initiativeId, subjectId, self.nameSelf, self.nameHash]);
    const known = ownOpened.get(key);
    if (typeof known === 'string') return known;
    if (known === undefined) {
      const privateKey = heldPrivateKey(initiativeId, subjectId);
      const publicKey = heldPublicKey(initiativeId, subjectId);
      if (privateKey && publicKey) {
        ownOpened.set(key, OPENING);
        const served = self.nameHash;
        void openNameForSelf(self.nameSelf, privateKey, publicKey, initiativeId)
          .then(async (name) => (name && NAME_RULE.test(name) && (await usernameHash(initiativeId, name)) === served ? name : null))
          .then((name) => {
            if (ownOpened.get(key) !== OPENING) return;
            ownOpened.set(key, name);
            redraw();
          });
      }
    }
  }
  return shownName(self.name, null, self.handle);
}

export function useOwnName(
  self: { handle: string; username?: string | null; name?: SealedName | null; nameSelf?: string | null; nameHash?: string | null } | null | undefined,
  initiativeId: string,
  subjectId: string | null,
): string | null {
  return useSyncExternalStore(subscribeShownNames, () => ownName(self, initiativeId, subjectId));
}

// For a file built once, such as the names workbook: waits while names are still opening, for at most two
// minutes.
export const SETTLE_CAP_MS = 120_000;
export async function settledShownName(
  person: { handle: string; sealed?: string | null; hash?: string | null } | null | undefined,
  _readable: string | null,
  handle: string | null,
  waitMs = 3000,
): Promise<string | null> {
  const started = Date.now();
  const own = theirs(person, handle);
  for (;;) {
    const opened = own ? openedName(own) : ({ state: 'none' } as OpenedName);
    const now = Date.now();
    const stalled = now - Math.max(started, lastProgressAt) > waitMs || now - started > SETTLE_CAP_MS;
    if (opened.state !== 'pending' || stalled) return opened.state === 'verified' ? opened.name : null;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

// The names a post's mentions are marked under: the readable ones it carries, and every sealed one that
// checks.
export function shownMentions(post: { mentions?: string[]; mentionNames?: Array<{ handle: string; sealed: string; hash: string }> }): string[] {
  const opened = (post.mentionNames ?? []).flatMap((n) => {
    const o = openedName(n);
    return o.state === 'verified' ? [o.name] : [];
  });
  return [...new Set([...(post.mentions ?? []), ...opened])];
}
