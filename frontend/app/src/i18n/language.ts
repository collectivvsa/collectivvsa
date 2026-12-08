// The interface language on this device. It follows the browser's language, and only a choice the member
// makes is kept in local storage. A sign-out removes that choice and returns to the browser's language.
import { useSyncExternalStore } from 'react';
import i18next from 'i18next';
import { onDisplayReset } from '../display/reset';

export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

const STORAGE_KEY = 'collectivvsa-language';

const listeners = new Set<() => void>();

function fromBrowser(): Language {
  try {
    const tags = navigator.languages?.length ? navigator.languages : [navigator.language];
    for (const tag of tags) {
      const base = tag.toLowerCase().split('-')[0];
      const match = LANGUAGES.find((lang) => lang === base);
      if (match) return match;
    }
  } catch {
  }
  return 'en';
}

function readStored(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const match = LANGUAGES.find((lang) => lang === stored);
    if (match) return match;
  } catch {
  }
  return fromBrowser();
}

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

export function setLanguage(language: Language): void {
  if (language === current) return;
  current = language;
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
  }
  void i18next.changeLanguage(language);
  applyDocumentLanguage(language);
  listeners.forEach((notify) => notify());
}

onDisplayReset(() => {
  const next = fromBrowser();
  if (next === current) return;
  current = next;
  void i18next.changeLanguage(next);
  applyDocumentLanguage(next);
  listeners.forEach((notify) => notify());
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
