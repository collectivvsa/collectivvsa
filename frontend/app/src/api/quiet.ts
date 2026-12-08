// The quiet window around an anonymous request from a signed-in tab, such as an in-app vouch scan: every
// request that carries the account is held, not dropped, and sent when the window ends. Holds live in this
// tab's memory only.

// A hold ends after five minutes at most, even if it is never released.
export const MAX_HOLD_MS = 5 * 60 * 1000;

let openHolds = 0;
let heldUntil = 0;
let lastSentAt = 0;
let waiters: Array<() => void> = [];
let wakeTimer: ReturnType<typeof setTimeout> | null = null;

export function requestsHeld(): boolean {
  return openHolds > 0 || Date.now() < heldUntil;
}

function settle(): void {
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  if (openHolds > 0) return;
  if (Date.now() < heldUntil) {
    wakeTimer = setTimeout(settle, heldUntil - Date.now());
    return;
  }
  const ready = waiters;
  waiters = [];
  for (const wake of ready) wake();
}

export function holdRequests(): () => void {
  openHolds += 1;
  let released = false;
  const cap = setTimeout(release, MAX_HOLD_MS);
  function release(): void {
    if (released) return;
    released = true;
    clearTimeout(cap);
    openHolds -= 1;
    settle();
  }
  return release;
}

export function holdRequestsFor(ms: number): void {
  heldUntil = Math.max(heldUntil, Date.now() + Math.min(ms, MAX_HOLD_MS));
  settle();
}

export function requestsResume(): Promise<void> {
  if (!requestsHeld()) return Promise.resolve();
  return new Promise((resolve) => waiters.push(resolve));
}

export function noteRequestSent(): void {
  lastSentAt = Date.now();
}

export function lastRequestSentAt(): number {
  return lastSentAt;
}

export function randomBetween(min: number, max: number): number {
  const r = crypto.getRandomValues(new Uint32Array(1))[0]! / 0xffffffff;
  return min + Math.floor(r * (max - min));
}

// Around each anonymous request: first a random 3 to 6 seconds since this tab's last request carrying the
// account, then a random 15 to 45 seconds more of holding, so the next request does not land beside it.
export const GAP_BEFORE_MS: readonly [number, number] = [3_000, 6_000];
export const HOLD_AFTER_MS: readonly [number, number] = [15_000, 45_000];

export async function keepDistance(): Promise<void> {
  const wait = lastSentAt + randomBetween(...GAP_BEFORE_MS) - Date.now();
  if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait));
}

export async function anonymously<T>(send: () => Promise<T>): Promise<T> {
  const during = holdRequests();
  try {
    return await send();
  } finally {
    holdRequestsFor(randomBetween(...HOLD_AFTER_MS));
    during();
  }
}

export function resetRequestHoldsForTests(): void {
  if (wakeTimer) clearTimeout(wakeTimer);
  wakeTimer = null;
  openHolds = 0;
  heldUntil = 0;
  lastSentAt = 0;
  const ready = waiters;
  waiters = [];
  for (const wake of ready) wake();
}
