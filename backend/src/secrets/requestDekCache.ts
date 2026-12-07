import { AsyncLocalStorage } from 'node:async_hooks';

export type DekCache = Map<string, Promise<Buffer>>;

export type DekCaches = Map<object, DekCache>;

const storage = new AsyncLocalStorage<DekCaches>();

export function runWithDekCache<T>(fn: (caches: DekCaches) => T): T {
  const caches: DekCaches = new Map();
  return storage.run(caches, () => fn(caches));
}

export function runDetached<T>(fn: () => T): T {
  return storage.exit(fn);
}

export function evictDekFromRequestCaches(kmsDekId: string): void {
  const caches = storage.getStore();
  if (!caches) return;
  for (const cache of caches.values()) cache.delete(kmsDekId);
}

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
