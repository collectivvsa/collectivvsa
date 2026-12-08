// Whether this browser offers to install the app, and the member's "Not now", kept in local storage as the
// time it was chosen and honoured for 60 days.
import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'collectivvsa-install-dismissed';

const DISMISS_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

const listeners = new Set<() => void>();
let deferred: BeforeInstallPromptEvent | null = null;

function notify(): void {
  listeners.forEach((listener) => listener());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

if (typeof localStorage !== 'undefined') {
  try {
    if (localStorage.getItem(STORAGE_KEY) === '1') {
      localStorage.setItem(STORAGE_KEY, String(Date.now()));
    }
  } catch {
  }
}

function isDismissed(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const at = Number(raw);
    if (!Number.isFinite(at) || at <= 0) return false;
    return Date.now() - at < DISMISS_WINDOW_MS;
  } catch {
    return false;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useCanInstall(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => deferred !== null,
    () => false,
  );
}

export function useShowInstallBanner(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => deferred !== null && !isDismissed(),
    () => false,
  );
}

export function dismissInstall(): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(Date.now()));
  } catch {
  }
  notify();
}

export function isIosSafari(): boolean {
  return typeof navigator !== 'undefined' && typeof (navigator as { standalone?: boolean }).standalone === 'boolean';
}

export function isInstalled(): boolean {
  if (typeof navigator !== 'undefined' && (navigator as { standalone?: boolean }).standalone === true) return true;
  return typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches;
}

export async function promptInstall(): Promise<void> {
  const event = deferred;
  if (!event) return;
  await event.prompt();
  deferred = null;
  notify();
}
