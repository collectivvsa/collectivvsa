// Keeps the four words of the send-a-code step in this tab's session storage, so a reload does not lose
// them: the challenge id, the words and their kinds, when they stop working, and the screen they are for.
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

// Kept for 29 minutes, a minute less than the server keeps the words. Where storage fails, nothing is
// kept.
export function keepWords(scope: string, words: KeptWords, now = Date.now()): void {
  try {
    const value: Stored = { scope, ...words, until: now + KEEP_MS };
    sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
  }
}

// Read back only for the same screen and before its time is up. A pair past its time, or malformed, is
// removed.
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

// Removes the kept words. The send-a-code screen calls it once the message is confirmed or the words are
// spent.
export function forgetWords(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
  }
}
