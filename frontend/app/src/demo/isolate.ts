// Keeps the demo page from touching what the app stores in this browser: storage lives in the page's
// memory, and the browser database is refused, so a member's real account on this device stays as it was.
import { enterDemoMode } from './flag';

const CARRIED = ['collectivvsa-language', 'collectivvsa-theme', 'collectivvsa-look'];

function memoryStorage(seed: Record<string, string> = {}): Storage {
  const items = new Map(Object.entries(seed));
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key: string) => items.get(key) ?? null,
    key: (index: number) => [...items.keys()][index] ?? null,
    removeItem: (key: string) => void items.delete(key),
    setItem: (key: string, value: string) => void items.set(key, String(value)),
  };
}

function refusingIndexedDB(): IDBFactory {
  const refused = (): IDBOpenDBRequest => {
    const request = {
      error: new DOMException('Storage is not used in the demo.', 'InvalidStateError'),
      onerror: null as ((event: Event) => void) | null,
      onsuccess: null,
      onupgradeneeded: null,
      onblocked: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    } as unknown as IDBOpenDBRequest;
    setTimeout(() => (request.onerror as ((event: Event) => void) | null)?.(new Event('error')), 0);
    return request;
  };
  return {
    open: refused,
    deleteDatabase: refused,
    databases: () => Promise.resolve([]),
    cmp: () => 0,
  } as unknown as IDBFactory;
}

export function isolateDemoPage(): void {
  const carried: Record<string, string> = {};
  for (const key of CARRIED) {
    try {
      const value = window.localStorage.getItem(key);
      if (value !== null) carried[key] = value;
    } catch {
    }
  }
  Object.defineProperty(window, 'localStorage', { value: memoryStorage(carried), configurable: true });
  Object.defineProperty(window, 'sessionStorage', { value: memoryStorage(), configurable: true });
  Object.defineProperty(window, 'indexedDB', { value: refusingIndexedDB(), configurable: true });
  enterDemoMode();
}

isolateDemoPage();
