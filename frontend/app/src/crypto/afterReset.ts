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
