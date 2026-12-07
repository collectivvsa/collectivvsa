export function withRefreshLock<T>(fn: () => Promise<T>, lockName = 'cva-refresh'): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (locks?.request) {
    return locks.request(lockName, fn);
  }
  return fn();
}
