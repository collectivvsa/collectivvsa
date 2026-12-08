// Picks a notification's words in its reader's language. A stored language that is unknown or missing
// means English, and a message not yet translated is sent in English.
import { digest as digestEn, email as emailEn, push as pushEn, support as supportEn } from './en.js';
import { es } from './es.js';

export const LOCALES = ['en', 'es'] as const;
export type Locale = (typeof LOCALES)[number];

export function resolveLocale(raw: string | null | undefined): Locale {
  return LOCALES.find((l) => l === raw) ?? 'en';
}

const EN = { email: emailEn, push: pushEn, digest: digestEn, support: supportEn } as const;

type Widen<T> = {
  [K in keyof T]: T[K] extends string
    ? string
    : T[K] extends (...args: never[]) => unknown
      ? T[K]
      : T[K] extends object
        ? Widen<T[K]>
        : T[K];
};

export type Copy = {
  email: Widen<typeof emailEn>;
  push: Widen<typeof pushEn>;
  digest: Widen<typeof digestEn>;
  support: Widen<typeof supportEn>;
};

export type LocaleCopy = {
  email?: Partial<Widen<typeof emailEn>>;
  push?: Partial<Widen<typeof pushEn>>;
  digest?: Partial<Widen<typeof digestEn>>;
  support?: Partial<Widen<typeof supportEn>>;
};

const MERGED: Record<Locale, Copy> = {
  en: EN,
  es: {
    email: { ...EN.email, ...(es.email ?? {}) },
    push: { ...EN.push, ...(es.push ?? {}) },
    digest: { ...EN.digest, ...(es.digest ?? {}) },
    support: { ...EN.support, ...(es.support ?? {}) },
  },
};

export function copyFor(locale: Locale): Copy {
  return MERGED[locale];
}
