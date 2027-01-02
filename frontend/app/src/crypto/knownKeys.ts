// Remembers, for each member's handle, the key their first opened text was written with, so a later change
// of key shows a notice. Kept on the server sealed to this member's own key, and held in memory while
// signed in.
import { boundToSession, onSessionEnd } from './sessionEnd';
import { ApiError, type Fetcher } from '../api/client';
import { getKnownKeys, putKnownKeys } from '../api/knownKeys';
import { b64urlDecode, b64urlEncode, randomBytes, utf8 } from './bytes';
import { bucketFor } from './padding';
import { ownCopyKey, ownCopyKeyFor, SecondHalfMissingError } from './secondHalf';

const MEMORY_SMALLEST = 1024;
const MEMORY_MOST = Math.floor(((400_000 - 's1.'.length - 16 - 1) * 3) / 4) - 16;
import { importPublicKey } from './e2ee';
import { heldSession, subscribeGroupKeys } from './groupKeyStore';
import { isHandle } from './handles';

interface Entry {
  first: string;
  confirmed: string[];
  named?: true;
}

export interface KnownMemory {
  entries: Map<string, Entry>;
  signers: Map<string, string>;
  historyDone: boolean;
}

interface Held extends KnownMemory {
  initiativeId: string;
  subjectId: string;
  loaded: boolean;
  dirty: boolean;
  urgent: boolean;
  signersVersion: number;
}

let held: Held | null = null;
let generation = 0;
const listeners = new Set<() => void>();

export function subscribeKnownKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function changed(): void {
  queueMicrotask(() => {
    for (const listener of listeners) listener();
  });
}

export function forgetKnownKeys(): void {
  generation += 1;
  held = null;
  saveFailures = 0;
  saveNotBefore = 0;
  changed();
}
onSessionEnd(forgetKnownKeys);

subscribeGroupKeys(() => {
  const session = heldSession();
  if (held && (!session || session.initiativeId !== held.initiativeId || session.subjectId !== held.subjectId)) forgetKnownKeys();
});

const label = (initiativeId: string, ownPublicKey: string) => utf8(`cva known keys v1|${initiativeId}|${ownPublicKey}`);

// A key only this member's private key can compute: ECDH of their private key with their own public key,
// then HKDF-SHA-256 under a label naming what it seals, giving an AES-256-GCM key.
export async function ownSealingKey(privateKey: CryptoKey, ownPublicKey: string, info: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importPublicKey(ownPublicKey) }, privateKey, 256);
  const base = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: b64urlDecode(ownPublicKey), info }, base, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

// The memory is sealed with that key, its JSON padded with spaces to a power of two from 1 KB, so its size
// shows only a size range, not how many handles it holds.
export async function lockKnownKeys(memory: Readonly<KnownMemory>, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string): Promise<string> {
  const what = label(initiativeId, ownPublicKey);
  const { form, key } = await ownCopyKey(privateKey, ownPublicKey, what, () => ownSealingKey(privateKey, ownPublicKey, what));
  const iv = randomBytes(12);
  const body = utf8(JSON.stringify({
    v: 1,
    h: [...memory.entries].filter(([handle]) => isHandle(handle)).map(([handle, e]) => (e.named ? [handle, e.first, e.confirmed, 1] : [handle, e.first, e.confirmed])),
    s: [...memory.signers].filter(([handle]) => isHandle(handle)),
    ...(memory.historyDone ? { d: 1 } : {}),
  }));
  const size = bucketFor(body.length, MEMORY_SMALLEST, MEMORY_MOST);
  const filled = new Uint8Array(size).fill(0x20);
  filled.set(body, 0);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: what }, key, filled));
  return `s${form}.${b64urlEncode(iv)}.${b64urlEncode(sealed)}`;
}

export async function openKnownKeys(locked: string, privateKey: CryptoKey, ownPublicKey: string, initiativeId: string): Promise<KnownMemory> {
  const [version, iv, body, extra] = locked.split('.');
  if (!/^s[12]$/.test(version!) || !iv || !body || extra !== undefined) throw new Error('not a memory of your own');
  const what = label(initiativeId, ownPublicKey);
  const key = await ownCopyKeyFor(version![1]!, privateKey, ownPublicKey, what, () => ownSealingKey(privateKey, ownPublicKey, what));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64urlDecode(iv), additionalData: what }, key, b64urlDecode(body));
  const parsed = JSON.parse(new TextDecoder().decode(plain)) as { v: number; h: Array<[string, string, string[], number?]>; s?: Array<[string, string]>; d?: number };
  if (parsed.v !== 1 || !Array.isArray(parsed.h)) throw new Error('unknown memory');
  return {
    entries: new Map(
      parsed.h
        .filter(([handle, first]) => isHandle(handle) && typeof first === 'string')
        .map(([handle, first, confirmed, named]) => [handle, { first, confirmed: Array.isArray(confirmed) ? confirmed : [], ...(named === 1 ? { named: true as const } : {}) }]),
    ),
    signers: new Map((Array.isArray(parsed.s) ? parsed.s : []).filter(([handle, fp]) => isHandle(handle) && typeof fp === 'string')),
    historyDone: parsed.d === 1,
  };
}

const emptyMemory = (): KnownMemory => ({ entries: new Map(), signers: new Map(), historyDone: false });

export interface MemberKeys {
  initiativeId: string;
  subjectId: string;
  privateKey: CryptoKey;
  publicKey: string;
}

// Fetches and opens the memory. When there is none, or it does not open, an empty one is started. An app
// that lacks the member's second half starts none: it asks for the password first.
export async function loadKnownKeys(fetcher: Fetcher, params: MemberKeys): Promise<void> {
  fetcher = boundToSession(fetcher);
  const mine = generation;
  const { locked } = await getKnownKeys(fetcher, params.initiativeId);
  let memory = emptyMemory();
  if (locked) {
    try {
      memory = await openKnownKeys(locked, params.privateKey, params.publicKey, params.initiativeId);
    } catch (err) {
      if (err instanceof SecondHalfMissingError) throw err;
    }
  }
  if (mine !== generation) return;
  const pending = held && held.initiativeId === params.initiativeId && held.subjectId === params.subjectId ? held.entries : new Map<string, Entry>();
  for (const [handle, entry] of pending) if (!memory.entries.has(handle)) memory.entries.set(handle, entry);
  held = {
    initiativeId: params.initiativeId, subjectId: params.subjectId, ...memory, loaded: true, dirty: pending.size > 0, urgent: false,
    signersVersion: (held?.signersVersion ?? 0) + 1,
  };
  changed();
}

// A mark that this app saw the group's history marked sealed. Once it is set, this app does not re-seal
// the group's fields again. Only this member's app can write it.
export function historyDoneHere(initiativeId: string, subjectId: string): boolean | null {
  const memory = loadedFor(initiativeId, subjectId);
  return memory ? memory.historyDone : null;
}

export function rememberHistoryDone(initiativeId: string, subjectId: string): void {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory || memory.historyDone) return;
  memory.historyDone = true;
  memory.dirty = true;
  memory.urgent = true;
  changed();
}

// The people on the organizing team this member checked by comparing words, each with their signing key's
// fingerprint. Recorded only by a word check, never on sight.
export function signerChecked(initiativeId: string, subjectId: string, handle: string, fingerprint: string): boolean | null {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory) return null;
  return isHandle(handle) && memory.signers.get(handle) === fingerprint;
}

export function rememberSignerCheck(initiativeId: string, subjectId: string, handle: string, fingerprint: string): void {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory || !isHandle(handle)) return;
  memory.signers.set(handle, fingerprint);
  memory.signersVersion += 1;
  memory.dirty = true;
  memory.urgent = true;
  changed();
}

export function forgetSignerChecksBut(initiativeId: string, subjectId: string, listed: ReadonlyMap<string, string>): void {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory) return;
  let forgot = false;
  for (const [handle, fingerprint] of memory.signers) {
    if (listed.get(handle) === fingerprint) continue;
    memory.signers.delete(handle);
    forgot = true;
  }
  if (forgot) {
    memory.signersVersion += 1;
    memory.dirty = true;
    memory.urgent = true;
    changed();
  }
}

export function knownSignersMark(initiativeId: string, subjectId: string): number | null {
  return loadedFor(initiativeId, subjectId)?.signersVersion ?? null;
}

// Saves the sealed memory to the server when it changed. First sights alone can wait for a later save.
// Past 6,000 handles the oldest first sights the member never confirmed are dropped. A save that fails
// on the way is tried again after a growing pause.
export const KNOWN_ENTRIES_KEPT = 6000;
function prune(memory: Held): void {
  if (memory.entries.size <= KNOWN_ENTRIES_KEPT) return;
  for (const [handle, entry] of memory.entries) {
    if (memory.entries.size <= KNOWN_ENTRIES_KEPT) break;
    if (entry.confirmed.length === 0 && !entry.named) memory.entries.delete(handle);
  }
}

const SAVE_RETRY_MS = [5_000, 10_000, 20_000, 40_000, 60_000];
let saveFailures = 0;
let saveNotBefore = 0;

export async function saveKnownKeys(fetcher: Fetcher, params: MemberKeys, opts: { sightsToo: boolean } = { sightsToo: true }): Promise<void> {
  fetcher = boundToSession(fetcher);
  const now = held;
  if (!now || !now.loaded || !now.dirty || now.initiativeId !== params.initiativeId || now.subjectId !== params.subjectId) return;
  if (!opts.sightsToo && !now.urgent) return;
  if (Date.now() < saveNotBefore) return;
  const wasUrgent = now.urgent;
  now.dirty = false;
  now.urgent = false;
  prune(now);
  try {
    await putKnownKeys(fetcher, params.initiativeId, await lockKnownKeys(now, params.privateKey, params.publicKey, params.initiativeId));
    saveFailures = 0;
    saveNotBefore = 0;
  } catch (err) {
    if (err instanceof ApiError && err.status >= 400 && err.status < 500) return;
    now.dirty = true;
    now.urgent = now.urgent || wasUrgent;
    saveNotBefore = Date.now() + SAVE_RETRY_MS[Math.min(saveFailures, SAVE_RETRY_MS.length - 1)]!;
    saveFailures += 1;
  }
}

export function knownKeysMark(initiativeId: string, subjectId: string): number | null {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory) return null;
  let confirmed = 0;
  for (const entry of memory.entries.values()) confirmed += entry.confirmed.length;
  return confirmed;
}

function loadedFor(initiativeId: string, subjectId: string): Held | null {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId && held.loaded ? held : null;
}

export type KeyStatus = 'unknown' | 'known' | 'changed';

// For a text that opened: a handle's first key is remembered, and any key that is neither that one nor one
// the member confirmed reads as changed.
export function keyStatus(initiativeId: string, subjectId: string, handle: string, fingerprint: string): KeyStatus {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory) return 'unknown';
  if (!isHandle(handle)) return 'changed';
  const entry = memory.entries.get(handle);
  if (!entry) {
    memory.entries.set(handle, { first: fingerprint, confirmed: [] });
    memory.dirty = true;
    changed();
    return 'known';
  }
  if (entry.named) {
    if (entry.first !== fingerprint && !entry.confirmed.includes(fingerprint)) return 'changed';
    delete entry.named;
    memory.dirty = true;
    changed();
    return 'known';
  }
  return entry.first === fingerprint || entry.confirmed.includes(fingerprint) ? 'known' : 'changed';
}

// For a key the server names: taken for a handle not yet seen, but marked as named, so the first text of
// theirs that opens, or a word check, replaces it.
export function namedKeyStatus(initiativeId: string, subjectId: string, handle: string, fingerprint: string): KeyStatus {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory) return 'unknown';
  if (!isHandle(handle)) return 'changed';
  const entry = memory.entries.get(handle);
  if (!entry) {
    memory.entries.set(handle, { first: fingerprint, confirmed: [], named: true });
    memory.dirty = true;
    changed();
    return 'known';
  }
  return entry.first === fingerprint || entry.confirmed.includes(fingerprint) ? 'known' : 'changed';
}

export function wouldBeChanged(initiativeId: string, subjectId: string, handle: string, fingerprint: string): boolean | null {
  const memory = loadedFor(initiativeId, subjectId);
  if (!memory) return null;
  if (!isHandle(handle)) return false;
  const entry = memory.entries.get(handle);
  if (!entry) return false;
  return entry.first !== fingerprint && !entry.confirmed.includes(fingerprint);
}

// After a matching word check, the key becomes a confirmed key for that handle.
export function confirmKey(initiativeId: string, subjectId: string, handle: string, fingerprint: string): void {
  if (!held || held.initiativeId !== initiativeId || held.subjectId !== subjectId || !isHandle(handle)) return;
  const entry = held.entries.get(handle);
  if (!entry || entry.named) {
    held.entries.set(handle, { first: fingerprint, confirmed: [] });
  } else if (!entry.confirmed.includes(fingerprint)) {
    entry.confirmed.push(fingerprint);
  }
  held.dirty = true;
  held.urgent = true;
  changed();
}
