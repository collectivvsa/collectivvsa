// Light or dark, kept in this device's local storage and applied to the page. Light is the default, and a
// sign-out returns to it.
import { useSyncExternalStore } from 'react';
import { onDisplayReset } from '../display/reset';
import { getActiveTheme } from '../themes/store';

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'collectivvsa-theme';
export const DEFAULT_MODE: Theme = 'light';

const listeners = new Set<() => void>();
let current: Theme = readStored();

function readStored(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
  }
  return DEFAULT_MODE;
}

function apply(theme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle('light', theme === 'light');
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getActiveTheme().chrome[theme]);
}

export function getTheme(): Theme {
  return current;
}

export function setTheme(theme: Theme): void {
  if (theme === current) return;
  current = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
  }
  apply(theme);
  listeners.forEach((notify) => notify());
}

export function toggleTheme(): void {
  setTheme(current === 'dark' ? 'light' : 'dark');
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

apply(current);
onDisplayReset(() => {
  if (current === DEFAULT_MODE) return;
  current = DEFAULT_MODE;
  apply(current);
  listeners.forEach((notify) => notify());
});

export function useTheme(): { theme: Theme; setTheme: (theme: Theme) => void; toggle: () => void } {
  const theme = useSyncExternalStore(subscribe, getTheme, getTheme);
  return { theme, setTheme, toggle: toggleTheme };
}
