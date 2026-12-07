import { WORD_KINDS, type WordKind } from '../../api/auth';

const KEY = 'collectivvsa-sent-words';
export const KEEP_MS = 29 * 60 * 1000;

export interface KeptWords {
  challengeId: string;
  words: string[];
  kinds: WordKind[];
  kind: WordKind;
}

interface Stored extends KeptWords {
  scope: string;
  until: number;
}

const isKind = (v: unknown): v is WordKind => typeof v === 'string' && (WORD_KINDS as readonly string[]).includes(v);

export function keepWords(scope: string, words: KeptWords, now = Date.now()): void {
  try {
    const value: Stored = { scope, ...words, until: now + KEEP_MS };
    sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
  }
}

export function keptWords(scope: string, now = Date.now()): KeptWords | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Stored>;
    const valid =
      typeof v.challengeId === 'string' &&
      Array.isArray(v.words) &&
      v.words.every((w) => typeof w === 'string') &&
      typeof v.until === 'number' &&
      v.until > now;
    if (!valid) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    if (v.scope !== scope) return null;
    const kinds = Array.isArray(v.kinds) && v.kinds.length === v.words!.length && v.kinds.every(isKind) ? v.kinds : v.words!.map(() => 'mixed' as const);
    return { challengeId: v.challengeId!, words: v.words!, kinds, kind: isKind(v.kind) ? v.kind : 'mixed' };
  } catch {
    return null;
  }
}

export function forgetWords(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
  }
}
