// Holds the invite words a join link carried after its "#", a part a browser does not send to any server.
// Kept in this tab's session storage for at most an hour until used, and removed at sign-out.
import { parseInviteWords, signerInFragment } from './inviteWords';

const PREFIX = 'cva-invite-words:';
const KEY = (initiativeId: string) => `${PREFIX}${initiativeId}`;
const SIGNER_PREFIX = 'cva-invite-signer:';
const SIGNER_KEY = (initiativeId: string) => `${SIGNER_PREFIX}${initiativeId}`;
export const PENDING_WORDS_MS = 60 * 60 * 1000;

export function forgetPendingInviteWords(): void {
  try {
    for (let i = window.sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = window.sessionStorage.key(i);
      if (key?.startsWith(PREFIX) || key?.startsWith(SIGNER_PREFIX)) window.sessionStorage.removeItem(key);
    }
  } catch {
  }
}

// Reads the words, and any fingerprint of the flyer's maker, from the link, keeps them, and takes them out
// of the address bar.
export function captureInviteWordsFromLocation(initiativeId: string): void {
  const hash = typeof window === 'undefined' ? '' : window.location.hash;
  if (!hash || hash.length < 2) return;
  const secret = parseInviteWords(hash);
  const signer = signerInFragment(hash);
  try {
    if (secret) window.sessionStorage.setItem(KEY(initiativeId), JSON.stringify({ words: secret.join('.'), until: Date.now() + PENDING_WORDS_MS }));
    if (signer) window.sessionStorage.setItem(SIGNER_KEY(initiativeId), JSON.stringify({ signer, until: Date.now() + PENDING_WORDS_MS }));
  } catch {
  }
  try {
    window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  } catch {
  }
}

// Reading leaves the words in place until they are dropped after use. Words past their hour are removed
// when read.
export function peekPendingInviteWords(initiativeId: string, now = Date.now()): number[] | null {
  try {
    const stored = window.sessionStorage.getItem(KEY(initiativeId));
    if (!stored) return null;
    const kept = JSON.parse(stored) as { words?: unknown; until?: unknown };
    const parts = typeof kept.words === 'string' ? kept.words.split('.').map(Number) : [];
    const usable = typeof kept.until === 'number' && kept.until > now && parts.length === 5 && parts.every((p) => Number.isInteger(p) && p >= 0 && p < 2048);
    if (!usable) window.sessionStorage.removeItem(KEY(initiativeId));
    return usable ? parts : null;
  } catch {
    return null;
  }
}

export function dropPendingInviteWords(initiativeId: string): void {
  try {
    window.sessionStorage.removeItem(KEY(initiativeId));
  } catch {
  }
}

export function takePendingInviteWords(initiativeId: string, now = Date.now()): number[] | null {
  const words = peekPendingInviteWords(initiativeId, now);
  dropPendingInviteWords(initiativeId);
  return words;
}

export function peekPendingSigner(initiativeId: string, now = Date.now()): string | null {
  try {
    const stored = window.sessionStorage.getItem(SIGNER_KEY(initiativeId));
    if (!stored) return null;
    const kept = JSON.parse(stored) as { signer?: unknown; until?: unknown };
    const usable = typeof kept.until === 'number' && kept.until > now && typeof kept.signer === 'string' && /^[A-Za-z0-9_-]{22}$/.test(kept.signer);
    if (!usable) window.sessionStorage.removeItem(SIGNER_KEY(initiativeId));
    return usable ? (kept.signer as string) : null;
  } catch {
    return null;
  }
}

export function dropPendingSigner(initiativeId: string): void {
  try {
    window.sessionStorage.removeItem(SIGNER_KEY(initiativeId));
  } catch {
  }
}
