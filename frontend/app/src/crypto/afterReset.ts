// A mark in this tab's session storage, per group, left by an email reset so the invite words box can say
// why the words are asked for again. Taken away once shown, and cleared for every group at sign-out.
const PREFIX = 'cva-after-reset:';
const KEY = (initiativeId: string) => `${PREFIX}${initiativeId}`;

export function markAfterReset(initiativeId: string): void {
  try {
    window.sessionStorage.setItem(KEY(initiativeId), '1');
  } catch {
  }
}

export function afterReset(initiativeId: string, clear = false): boolean {
  try {
    const set = window.sessionStorage.getItem(KEY(initiativeId)) === '1';
    if (clear) window.sessionStorage.removeItem(KEY(initiativeId));
    return set;
  } catch {
    return false;
  }
}

export function forgetAfterReset(): void {
  try {
    for (let i = window.sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = window.sessionStorage.key(i);
      if (key?.startsWith(PREFIX)) window.sessionStorage.removeItem(key);
    }
  } catch {
  }
}
