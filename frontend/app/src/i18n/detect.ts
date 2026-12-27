// Which language to start in: a choice kept on this device, otherwise the browser's own, otherwise English.
export const LANGUAGES = ['en', 'es'] as const;
export type Language = (typeof LANGUAGES)[number];

export const STORAGE_KEY = 'collectivvsa-language';

export function fromBrowser(): Language {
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

export function readStored(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const match = LANGUAGES.find((lang) => lang === stored);
    if (match) return match;
  } catch {
  }
  return fromBrowser();
}
