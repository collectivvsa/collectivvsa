// Where the app's wording is downloaded from, one file for each language.
import type { Language } from './detect';

export const APP_COPY = {
  en: () => import('virtual:app-copy/en'),
  es: () => import('virtual:app-copy/es'),
} satisfies Record<Language, unknown>;
