// Which theme this device shows, kept in local storage. Only a theme this build offers can be applied, and
// a sign-out returns to the default.
import { useSyncExternalStore } from 'react';
import { onDisplayReset } from '../display/reset';
import { DEFAULT_THEME, findTheme } from './registry';
import type { ThemeDefinition } from './types';

const STORAGE_KEY = 'collectivvsa-look';

const listeners = new Set<() => void>();

function readStored(): ThemeDefinition {
  try {
    return findTheme(localStorage.getItem(STORAGE_KEY)) ?? DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

let current: ThemeDefinition = readStored();

function apply(theme: ThemeDefinition): void {
  try {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme.id);
    const mode = root.classList.contains('light') ? 'light' : 'dark';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.chrome[mode]);
  } catch {
  }
}

function change(next: ThemeDefinition): void {
  if (next === current) return;
  current = next;
  apply(next);
  listeners.forEach((notify) => notify());
}

export function getActiveTheme(): ThemeDefinition {
  return current;
}

export function setActiveTheme(id: string): void {
  const next = findTheme(id);
  if (!next) return;
  try {
    localStorage.setItem(STORAGE_KEY, next.id);
  } catch {
  }
  change(next);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

apply(current);
onDisplayReset(() => change(DEFAULT_THEME));

export function useActiveTheme(): ThemeDefinition {
  return useSyncExternalStore(subscribe, getActiveTheme, getActiveTheme);
}
