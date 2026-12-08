// Holds the signed-in member's private key in two places: unexportable in this page's memory, and one copy
// in the device's IndexedDB, locked by the session's unlock value. Sign-out clears both.
import { endSession } from './sessionEnd';
import { checkedPublicKey, deviceLockKey, lockPrivateKey, publicKeyOf, unlockPrivateKey, usable } from './e2ee';
import { forgetGroupKeys } from './groupKeyStore';
import { forgetTypedName } from './typedName';

const DB_NAME = 'cva-e2ee';
const STORE = 'device-copies';

// The device copy is one record under a fixed name. It names no group or member: its lock is bound to
// them.
interface DeviceCopy {
  id: string;
  deviceCopy: string;
}

const COPY_ID = 'copy';

// Only writing a copy creates the device database, a read never does, and removing the copy deletes the
// whole database.
function openStore(createIfMissing: boolean): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = (event) => {
        if (!createIfMissing && event.oldVersion === 0) {
          request.transaction?.abort();
          return;
        }
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const DROP_TIMEOUT_MS = 3_000;

function dropDeviceCopy(): Promise<void> {
  return new Promise<void>((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') return resolve();
      const timer = setTimeout(resolve, DROP_TIMEOUT_MS);
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = done;
      request.onerror = done;
    } catch {
      resolve();
    }
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await openStore(mode === 'readwrite');
  if (!db) return null;
  try {
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE, mode);
      const request = run(tx.objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

let held: { initiativeId: string; subjectId: string; privateKey: CryptoKey; publicKey: string } | null = null;

// A sign-out during a load wins: a load begun before it keeps nothing in memory and leaves no copy on the
// device.
let epoch = 0;

export function memberKeysEpoch(): number {
  return epoch;
}

export function heldPrivateKey(initiativeId: string, subjectId: string): CryptoKey | null {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId ? held.privateKey : null;
}

export function heldPublicKey(initiativeId: string, subjectId: string): string | null {
  return held && held.initiativeId === initiativeId && held.subjectId === subjectId ? held.publicKey : null;
}

// After sign-in: opens the private key with the lock key, checks the server's public key against it,
// replaces any device copy with one locked for this session, group and member, and keeps an unexportable
// copy in memory.
export async function holdAfterSignIn(params: {
  initiativeId: string;
  subjectId: string;
  lockKey: CryptoKey;
  purpose: 'password' | 'recovery-code' | 'organizer-key';
  keys: { publicKey: string; privateKey: string };
  unlockSecret?: string;
  startedIn?: number;
}): Promise<void> {
  const mine = params.startedIn ?? epoch;
  if (mine !== epoch) return;
  const opened = await unlockPrivateKey(params.keys.privateKey, params.lockKey, params.purpose, true);
  const publicKey = await checkedPublicKey(opened, params.keys.publicKey);
  if (params.unlockSecret) {
    const owner = { initiativeId: params.initiativeId, subjectId: params.subjectId };
    const deviceCopy = await lockPrivateKey(opened, await deviceLockKey(params.unlockSecret, owner), 'device');
    if (mine !== epoch) return;
    await withStore('readwrite', (store) => {
      store.clear();
      return store.put({ id: COPY_ID, deviceCopy } satisfies DeviceCopy);
    });
    if (mine !== epoch) {
      await dropDeviceCopy();
      return;
    }
  }
  const privateKey = await usable(opened);
  if (mine !== epoch) return;
  held = { initiativeId: params.initiativeId, subjectId: params.subjectId, privateKey, publicKey };
}

// After a reload: opens the device copy with the unlock value the session restore returned. With no unlock
// value, or a copy that does not open, the copy is deleted and the password is asked for.
export async function holdAfterRestore(params: { initiativeId: string; subjectId: string; unlockSecret?: string }): Promise<boolean> {
  const mine = epoch;
  const stored = await withStore<DeviceCopy | undefined>('readonly', (store) => store.get(COPY_ID) as IDBRequest<DeviceCopy | undefined>);
  if (!stored) return false;
  if (!params.unlockSecret) {
    await dropDeviceCopy();
    return false;
  }
  try {
    const owner = { initiativeId: params.initiativeId, subjectId: params.subjectId };
    const opened = await unlockPrivateKey(stored.deviceCopy, await deviceLockKey(params.unlockSecret, owner), 'device', true);
    const publicKey = await publicKeyOf(opened);
    const privateKey = await usable(opened);
    if (mine !== epoch) return false;
    held = { initiativeId: params.initiativeId, subjectId: params.subjectId, privateKey, publicKey };
    return true;
  } catch {
    await dropDeviceCopy();
    return false;
  }
}

// Deletes the device copy when this page holds no key. The app calls it when the server refuses the
// session.
export async function forgetLeftoverDeviceCopy(): Promise<void> {
  if (held) return;
  await dropDeviceCopy();
}

// At sign-out: every key store forgets, the member's key and the group keys leave memory, the typed name
// is forgotten, and the device copy is deleted.
export async function forgetMemberKeys(): Promise<void> {
  endSession();
  epoch += 1;
  held = null;
  forgetGroupKeys();
  forgetTypedName();
  await dropDeviceCopy();
}
