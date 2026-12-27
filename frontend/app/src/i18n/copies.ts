// The wording this page has loaded, by language.
import type { Language } from './detect';

export type Copy = Readonly<Record<string, unknown>>;

const held = new Map<Language, Copy>();

export function holdCopy(language: Language, copy: Copy): void {
  held.set(language, copy);
}

export function heldCopy(language: string): Copy | undefined {
  return held.get(language as Language);
}
