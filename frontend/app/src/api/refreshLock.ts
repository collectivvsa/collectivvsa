// One refresh at a time across every tab and the service worker, through a browser lock, so two contexts
// never present the same refresh cookie at once. The operator console uses a lock of its own.
export function withRefreshLock<T>(fn: () => Promise<T>, lockName = 'cva-refresh'): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks?.request) {
    return locks.request(lockName, fn);
  }
  return fn();
}
