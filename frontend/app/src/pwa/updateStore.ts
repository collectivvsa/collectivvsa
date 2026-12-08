// Notices when a newer build of the app has taken over this tab, and checks for one every hour.
import { useSyncExternalStore } from 'react';

const POLL_MS = 60 * 60 * 1000;

const listeners = new Set<() => void>();
let updateReady = false;
let typed = false;

function notify(): void {
  updateReady = true;
  listeners.forEach((listener) => listener());
}

// Only a flag that something was typed on this page is kept. What was typed is never read.
if (typeof document !== 'undefined') {
  document.addEventListener(
    'input',
    () => {
      typed = true;
    },
    { capture: true, once: true },
  );
}

export function hasTypedSinceLoad(): boolean {
  return typed;
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = navigator.serviceWorker.controller !== null;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) notify();
  });

  void navigator.serviceWorker.ready.then((registration) => {
    const timer = setInterval(() => {
      void registration.update().catch(() => {});
    }, POLL_MS);
    (timer as unknown as { unref?: () => void }).unref?.();
  });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => updateReady,
    () => false,
  );
}

export function __announceUpdateForTests(): void {
  notify();
}

export function reloadForUpdate(): void {
  window.location.reload();
}
