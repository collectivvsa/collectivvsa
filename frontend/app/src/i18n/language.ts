// The interface language on this device. It follows the browser's language, and only a choice the member
// makes is kept in local storage. A sign-out removes that choice and returns to the browser's language.
import { useSyncExternalStore } from 'react';
import i18next from 'i18next';
import { onDisplayReset } from '../display/reset';
import { heldCopy } from './copies';
import { fromBrowser, LANGUAGES, readStored, STORAGE_KEY, type Language } from './detect';
import { loadCopy } from './loadCopy';

export { LANGUAGES, type Language };

const listeners = new Set<() => void>();

function applyDocumentLanguage(language: Language): void {
  try {
    document.documentElement.lang = language;
  } catch {
  }
}

let current: Language = readStored();
applyDocumentLanguage(current);

export function getLanguage(): Language {
  return current;
}

let wanted: Language = current;

async function show(language: Language, keep: () => void): Promise<void> {
  wanted = language;
  if (!heldCopy(language)) {
    try {
      await loadCopy(language);
    } catch {
      if (wanted === language) wanted = current;
      return;
    }
    if (wanted !== language) return;
  }
  if (language === current) return;
  current = language;
  keep();
  if (i18next.isInitialized) void i18next.changeLanguage(language);
  applyDocumentLanguage(language);
  listeners.forEach((notify) => notify());
}

export function setLanguage(language: Language): Promise<void> {
  if (language === current && wanted === current) return Promise.resolve();
  return show(language, () => {
    try {
      localStorage.setItem(STORAGE_KEY, language);
    } catch {
    }
  });
}

onDisplayReset(() => {
  const next = fromBrowser();
  if (next === current && wanted === current) return;
  void show(next, () => undefined);
});

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLanguage(): { language: Language; setLanguage: (language: Language) => void } {
  const language = useSyncExternalStore(subscribe, getLanguage, getLanguage);
  return { language, setLanguage };
}
