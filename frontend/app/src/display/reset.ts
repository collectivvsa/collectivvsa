export const DISPLAY_STORAGE_KEYS = ['collectivvsa-theme', 'collectivvsa-language', 'collectivvsa-look'] as const;

const EVENT = 'cva:display-reset';

export function resetDisplaySettings(): void {
  try {
    for (const key of DISPLAY_STORAGE_KEYS) localStorage.removeItem(key);
  } catch {
  }
  try {
    window.dispatchEvent(new Event(EVENT));
  } catch {
  }
}

export function onDisplayReset(handler: () => void): void {
  try {
    window.addEventListener(EVENT, handler);
  } catch {
  }
}
