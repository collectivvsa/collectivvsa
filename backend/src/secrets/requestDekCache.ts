// The development key manager's per-request cache: a key read during one web request is reused only
// until that request's response is done. Work that outlives its request reads every key afresh.
import { AsyncLocalStorage } from 'node:async_hooks';

export type DekCache = Map<string, Promise<Buffer>>;

export type DekCaches = Map<object, DekCache>;

const storage = new AsyncLocalStorage<DekCaches>();

// Runs one request with its own empty cache.
export function runWithDekCache<T>(fn: (caches: DekCaches) => T): T {
  const caches: DekCaches = new Map();
  return storage.run(caches, () => fn(caches));
}

// Runs work that outlives its request with no cache at all.
export function runDetached<T>(fn: () => T): T {
  return storage.exit(fn);
}

// Drops a destroyed key from every cache in the current request.
export function evictDekFromRequestCaches(kmsDekId: string): void {
  const caches = storage.getStore();
  if (!caches) return;
  for (const cache of caches.values()) cache.delete(kmsDekId);
}

// Empties a request's caches once its response is done.
export function clearDekCache(caches: DekCaches): void {
  for (const cache of caches.values()) cache.clear();
  caches.clear();
}

export function currentDekCache(owner: object): DekCache | undefined {
  const caches = storage.getStore();
  if (!caches) return undefined;
  let cache = caches.get(owner);
  if (!cache) {
    cache = new Map();
    caches.set(owner, cache);
  }
  return cache;
}
