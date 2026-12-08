// The three display settings on this device: light or dark, the language and the theme. A sign-out, and a
// sign-in that replaces another account, remove them from local storage and return the screen to the
// defaults.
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
