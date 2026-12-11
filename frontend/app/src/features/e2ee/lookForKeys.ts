// A prompt for this app's key checks to look now: after the group's key is renewed elsewhere, or when the
// server refuses a write sealed under an older key.
const listeners = new Set<() => void>();
const AT_MOST_EVERY_MS = 2_000;
let lastAt = Number.NEGATIVE_INFINITY;

export function lookForKeysNow(): void {
  const now = Date.now();
  if (now - lastAt < AT_MOST_EVERY_MS) return;
  lastAt = now;
  for (const listener of [...listeners]) listener();
}

export function onLookForKeys(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function forgetKeyLooks(): void {
  lastAt = Number.NEGATIVE_INFINITY;
}
