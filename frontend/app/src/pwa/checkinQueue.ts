// The offline check-in queue, in this device's IndexedDB: a check-in made without a connection waits here
// to be sent. An entry holds the check-in code, the time, and the account, group and role that made it.
// Entries and results older than 24 hours are deleted at app start and when they are next read.
import { ApiError } from '../api/client';
import { claimsMatch } from '../api/accessTokenClaims';

const DB_NAME = 'cva-checkin-queue';
const STORE_NAME = 'pending';
const OUTCOME_STORE = 'outcomes';
const DB_VERSION = 2;
const DELETE_TIMEOUT_MS = 2_000;
// The device's sign-in marker in local storage: one random value shared by the tabs, or "signed-out" after
// a sign-out. It names no account or group.
const SESSION_KEY = 'cva:checkin-queue-session';
const SIGNED_OUT = 'signed-out';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export interface CheckinIdentity {
  sub: string;
  initiativeId: string;
  role: string;
}

export interface QueuedCheckin extends Partial<CheckinIdentity> {
  id: number;
  code: string;
  queuedAt: number;
  session?: string;
}

export interface CheckinOutcome extends CheckinIdentity {
  id: number;
  code: string;
  at: number;
  session?: string;
  status: 'confirmed' | 'rejected';
  errorCode?: string;
  result?: unknown;
}

function openDb(): Promise<IDBDatabase> {
  return open(true) as Promise<IDBDatabase>;
}

async function openExistingDb(): Promise<IDBDatabase | null> {
  return open(false);
}

function open(createIfMissing: boolean): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let refused = false;
    request.onupgradeneeded = (event) => {
      if (!createIfMissing && event.oldVersion === 0) {
        refused = true;
        request.transaction?.abort();
        return;
      }
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains(OUTCOME_STORE)) {
        db.createObjectStore(OUTCOME_STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => (refused ? resolve(null) : reject(request.error));
  });
}

let tabSession: string | null = null;

// A tab may add to the queue only while it holds the device's current marker. A member's sign-in makes a
// new marker and a reload adopts the existing one, so a tab left from an earlier sign-in is refused.
export function joinDeviceSession(): void {
  setDeviceSession(false);
}

export function startDeviceSession(): void {
  setDeviceSession(true);
}

function setDeviceSession(rotate: boolean): void {
  try {
    const store = markerStore();
    const existing = store?.getItem(SESSION_KEY) ?? null;
    const usable = !rotate && existing !== null && existing !== SIGNED_OUT;
    tabSession = usable ? existing : newSessionToken();
    if (!usable) store?.setItem(SESSION_KEY, tabSession);
  } catch {
    tabSession = null;
  }
}

// Accounts that signed out in this tab, kept in memory only, so a check-in still in flight for one of them
// is not written afterwards.
const signedOutAccounts = new Set<string>();

function accountKey(identity: CheckinIdentity): string {
  return `${identity.sub}|${identity.initiativeId}|${identity.role}`;
}

export function closeCheckinQueueFor(identity: CheckinIdentity): void {
  signedOutAccounts.add(accountKey(identity));
}

export function reopenCheckinQueueFor(identity: CheckinIdentity): void {
  signedOutAccounts.delete(accountKey(identity));
}

export function closeCheckinQueue(): void {
  tabSession = null;
  try {
    markerStore()?.setItem(SESSION_KEY, SIGNED_OUT);
  } catch {
  }
}

function queueIsClosed(): boolean {
  const store = markerStore();
  if (!store) return false;
  try {
    const active = store.getItem(SESSION_KEY);
    if (active === null) return false;
    return active === SIGNED_OUT || tabSession === null || active !== tabSession;
  } catch {
    return false;
  }
}

function newSessionToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function markerStore(): DeviceMarkerStore | undefined {
  return (globalThis as { localStorage?: DeviceMarkerStore }).localStorage;
}

interface DeviceMarkerStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

// Adds a check-in, bound to the account and to the check-in round it was for. Refused when this tab is not
// part of the device's current sign-in or the account signed out here. Only this call creates the
// database.
export async function enqueueCheckin(code: string, identity: CheckinIdentity, session?: string): Promise<void> {
  if (queueIsClosed()) throw new Error('this tab does not belong to the current sign-in on this device');
  if (signedOutAccounts.has(accountKey(identity))) throw new Error('this account has signed out on this device');
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).add({
        code,
        queuedAt: Date.now(),
        session,
        sub: identity.sub,
        initiativeId: identity.initiativeId,
        role: identity.role,
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Reads the queue and deletes entries older than 24 hours. Reading never creates the database.
export async function listPendingCheckins(): Promise<QueuedCheckin[]> {
  const db = await openExistingDb();
  if (!db) return [];
  let all: QueuedCheckin[];
  try {
    all = await new Promise<QueuedCheckin[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).getAll();
      request.onsuccess = () => resolve(request.result as QueuedCheckin[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }

  const now = Date.now();
  const fresh = all.filter((item) => now - item.queuedAt <= MAX_AGE_MS);
  const expired = all.filter((item) => now - item.queuedAt > MAX_AGE_MS);
  if (expired.length > 0) {
    await Promise.all(expired.map((item) => removePendingCheckin(item.id)));
  }
  return fresh;
}

// Run at app start: deletes queued entries and results older than 24 hours, even if the check-in screen is
// never opened.
export async function purgeExpiredCheckins(): Promise<void> {
  try {
    await listPendingCheckins();
    await purgeExpiredOutcomes();
  } catch {
  }
}

async function purgeExpiredOutcomes(): Promise<void> {
  const db = await openExistingDb();
  if (!db) return;
  let all: CheckinOutcome[];
  try {
    all = await new Promise<CheckinOutcome[]>((resolve, reject) => {
      const tx = db.transaction(OUTCOME_STORE, 'readonly');
      const request = tx.objectStore(OUTCOME_STORE).getAll();
      request.onsuccess = () => resolve(request.result as CheckinOutcome[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
  const now = Date.now();
  await Promise.all(all.filter((o) => now - o.at > MAX_AGE_MS).map((o) => removeOutcome(o.id)));
}

// The waiting count shown on screen counts only the signed-in account's entries for the current check-in.
export async function countPendingCheckinsFor(current: CheckinIdentity | null, session?: string): Promise<number> {
  const all = await listPendingCheckins();
  return all.filter((item) => item.sub && claimsMatch(item, current) && item.session === session).length;
}

export async function countAllPendingCheckinsFor(current: CheckinIdentity | null): Promise<number> {
  const all = await listPendingCheckins();
  return all.filter((item) => item.sub && claimsMatch(item, current)).length;
}

// Each result is shown once: the signed-in account's results are read and deleted, results from an earlier
// check-in are deleted unshown, and other accounts' results are left alone.
export async function takeCheckinOutcomesFor(
  current: CheckinIdentity | null,
  session?: string,
): Promise<CheckinOutcome[]> {
  const db = await openExistingDb();
  if (!db) return [];
  let all: CheckinOutcome[];
  try {
    all = await new Promise<CheckinOutcome[]>((resolve, reject) => {
      const tx = db.transaction(OUTCOME_STORE, 'readonly');
      const request = tx.objectStore(OUTCOME_STORE).getAll();
      request.onsuccess = () => resolve(request.result as CheckinOutcome[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }

  const now = Date.now();
  const mine: CheckinOutcome[] = [];
  const drop: number[] = [];
  for (const outcome of all) {
    const expired = now - outcome.at > MAX_AGE_MS;
    if (expired || !claimsMatch(outcome, current)) {
      if (expired) drop.push(outcome.id);
      continue;
    }
    if (outcome.session !== session) {
      drop.push(outcome.id);
      continue;
    }
    mine.push(outcome);
    drop.push(outcome.id);
  }
  await Promise.all(drop.map((id) => removeOutcome(id)));
  return mine.sort((a, b) => a.at - b.at);
}

async function removeOutcome(id: number): Promise<void> {
  const db = await openExistingDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTCOME_STORE, 'readwrite');
      tx.objectStore(OUTCOME_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function isSameQueuedCheckin(row: QueuedCheckin | undefined, item: QueuedCheckin): boolean {
  if (!row) return false;
  return (
    row.sub === item.sub &&
    row.initiativeId === item.initiativeId &&
    row.role === item.role &&
    row.code === item.code &&
    row.queuedAt === item.queuedAt
  );
}

// After a send, the result is written and the entry removed in one transaction, and only if the stored
// entry is still the one that was sent. Nothing is written if the database is gone or the account has
// signed out in this tab.
async function settleDrainedCheckin(item: QueuedCheckin, outcome: Omit<CheckinOutcome, 'id'> | null): Promise<void> {
  if (outcome && signedOutAccounts.has(accountKey(outcome))) return;
  const db = await openExistingDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(outcome ? [STORE_NAME, OUTCOME_STORE] : [STORE_NAME], 'readwrite');
      const pending = tx.objectStore(STORE_NAME);
      const read = pending.get(item.id);
      read.onsuccess = () => {
        if (!isSameQueuedCheckin(read.result as QueuedCheckin | undefined, item)) return;
        if (outcome) tx.objectStore(OUTCOME_STORE).add(outcome);
        pending.delete(item.id);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

async function removePendingCheckin(id: number): Promise<void> {
  const db = await openExistingDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// Only answers that a retry cannot change delete a queued check-in: a wrong code, a check-in that is not
// open, a malformed request, or a session that is not a member's. Any other failure keeps it.
const TERMINAL_CHECKIN_ERRORS = new Set(['incorrect_code', 'checkin_not_active', 'participant_only']);

function isTerminalCheckinFailure(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return err.status === 400 || TERMINAL_CHECKIN_ERRORS.has(err.code);
}

function isDrainStoppingFailure(err: unknown): boolean {
  if (!(err instanceof ApiError)) return true;
  if (err.code === 'network_error' || err.status === 0) return true;
  return err.status === 401 || err.status === 403 || err.status === 408 || err.status === 429 || err.status >= 500;
}

export interface DrainResult<T> {
  confirmed: T[];
  rejected: Array<{ code: string; error: ApiError }>;
}

async function listOutcomes(): Promise<CheckinOutcome[]> {
  const db = await openExistingDb();
  if (!db) return [];
  try {
    return await new Promise<CheckinOutcome[]>((resolve, reject) => {
      const tx = db.transaction(OUTCOME_STORE, 'readonly');
      const request = tx.objectStore(OUTCOME_STORE).getAll();
      request.onsuccess = () => resolve(request.result as CheckinOutcome[]);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

// At an organizer's sign-out: deletes only that organizer's own queued entries and results, leaving other
// accounts' alone. Reports whether the deletion finished.
export async function clearCheckinsFor(current: CheckinIdentity | null): Promise<boolean> {
  if (!current?.sub) return true;
  closeCheckinQueueFor(current);
  try {
    for (const item of await listPendingCheckins()) {
      if (item.sub && claimsMatch(item, current)) await removePendingCheckin(item.id);
    }
    for (const outcome of await listOutcomes()) {
      if (outcome.sub && claimsMatch(outcome, current)) await removeOutcome(outcome.id);
    }
    return true;
  } catch {
    return false;
  }
}

// At a member's sign-out: stops every tab on the device from queueing, then deletes the whole database.
// Reports whether the deletion was confirmed within two seconds.
export async function deleteCheckinQueue(): Promise<boolean> {
  closeCheckinQueue();
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), DELETE_TIMEOUT_MS);
      const settle = (deleted: boolean) => {
        clearTimeout(timer);
        resolve(deleted);
      };
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = () => settle(true);
      request.onerror = () => settle(false);
    });
  } catch {
    return false;
  }
}

// Sends queued check-ins in order, only those made by the signed-in account. An entry with no owner is
// deleted unsent. It stops at a network, sign-in, rate-limit or server failure and keeps the rest for
// later.
export async function drainPendingCheckins<T>(
  confirmFn: (code: string) => Promise<T>,
  current: CheckinIdentity | null,
): Promise<DrainResult<T>> {
  const confirmed: T[] = [];
  const rejected: Array<{ code: string; error: ApiError }> = [];

  const owner = current;
  for (const item of await listPendingCheckins()) {
    if (!item.sub) {
      await settleDrainedCheckin(item, null);
      continue;
    }
    if (!claimsMatch(item, current)) {
      continue;
    }
    try {
      const result = await confirmFn(item.code);
      await settleDrainedCheckin(item, {
        ...owner!,
        session: item.session,
        code: item.code,
        at: Date.now(),
        status: 'confirmed',
        result,
      });
      confirmed.push(result);
    } catch (err) {
      if (!isTerminalCheckinFailure(err)) {
        if (isDrainStoppingFailure(err)) break;
        continue;
      }
      const error = err as ApiError;
      await settleDrainedCheckin(item, {
        ...owner!,
        session: item.session,
        code: item.code,
        at: Date.now(),
        status: 'rejected',
        errorCode: error.code,
      });
      rejected.push({ code: item.code, error });
    }
  }

  return { confirmed, rejected };
}
