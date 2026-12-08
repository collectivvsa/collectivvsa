// The waiting vouches on this device, in IndexedDB, each attached to the member's seat later, at a random
// moment 2 to 24 hours after it was saved.
import type { PhoneToken } from '../../api/vouch';

const DB_NAME = 'cva-vouch-tokens';
const STORE = 'tokens';
const DB_VERSION = 1;
export const TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_DELAY_MS = 2 * 60 * 60 * 1000;
const MAX_DELAY_MS = 24 * 60 * 60 * 1000;
const DROP_TIMEOUT_MS = 3_000;

export interface StoredVouch {
  id?: number;
  initiativeId: string;
  kind?: 'vouch' | 'verify';
  vouch: PhoneToken;
  joinPass?: PhoneToken;
  attachAfter: number;
  savedAt: number;
}

// The moment is chosen at random on this device, never by the server.
export function randomAttachAfter(now: number = Date.now()): number {
  const span = MAX_DELAY_MS - MIN_DELAY_MS;
  const r = crypto.getRandomValues(new Uint32Array(1))[0]! / 0xffffffff;
  return now + MIN_DELAY_MS + Math.floor(r * span);
}

// Only a save creates the database. A read opens one that exists or nothing, so reading leaves no trace.
function open(createIfMissing: boolean): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let refused = false;
    request.onupgradeneeded = (event) => {
      if (!createIfMissing && event.oldVersion === 0) {
        refused = true;
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => (refused ? resolve(null) : reject(request.error));
  });
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveVouch(record: Omit<StoredVouch, 'id' | 'savedAt' | 'attachAfter'> & { attachAfter?: number }): Promise<void> {
  const db = await open(true);
  if (!db) return;
  try {
    const now = Date.now();
    await run(db, 'readwrite', (s) => s.add({ ...record, attachAfter: record.attachAfter ?? randomAttachAfter(now), savedAt: now }));
  } finally {
    db.close();
  }
}

// Once the last vouch is removed, the whole database is deleted, so an empty one does not stay behind.
async function closeAndDropIfEmpty(db: IDBDatabase): Promise<void> {
  let empty = false;
  try {
    empty = (await run(db, 'readonly', (s) => s.count())) === 0;
  } finally {
    db.close();
  }
  if (!empty) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, DROP_TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = done;
    request.onerror = done;
  });
}

// A token older than 30 days is deleted when it is found.
export async function waitingVouches(initiativeId?: string): Promise<StoredVouch[]> {
  const db = await open(false).catch(() => null);
  if (!db) return [];
  let removed = false;
  try {
    const all = (await run(db, 'readonly', (s) => s.getAll())) as StoredVouch[];
    const now = Date.now();
    const live: StoredVouch[] = [];
    for (const v of all) {
      if (now - v.savedAt > TOKEN_MAX_AGE_MS) {
        if (v.id !== undefined) await run(db, 'readwrite', (s) => s.delete(v.id!));
        removed = true;
      } else if (initiativeId === undefined || v.initiativeId === initiativeId) {
        live.push(v);
      }
    }
    return live;
  } finally {
    if (removed) await closeAndDropIfEmpty(db);
    else db.close();
  }
}

export async function deleteVouch(id: number): Promise<void> {
  const db = await open(false).catch(() => null);
  if (!db) return;
  try {
    await run(db, 'readwrite', (s) => s.delete(id));
  } finally {
    await closeAndDropIfEmpty(db);
  }
}

export async function deleteVouchesFor(initiativeId: string): Promise<void> {
  for (const v of await waitingVouches(initiativeId)) {
    if (v.id !== undefined) await deleteVouch(v.id);
  }
}
