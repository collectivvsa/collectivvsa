// Which operator notices this browser dismissed, by notice id, in local storage only. Never sent to the
// server, and removed at every sign-in and sign-out.
import { useCallback, useState } from 'react';

const STORAGE_KEY = 'dismissed:broadcasts';

function load(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function useDismissedBroadcasts(): { isDismissed: (id: string) => boolean; dismiss: (id: string) => void } {
  const [dismissed, setDismissed] = useState<Set<string>>(load);

  const dismiss = useCallback((id: string) => {
    setDismissed((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch {
      }
      return next;
    });
  }, []);

  const isDismissed = useCallback((id: string) => dismissed.has(id), [dismissed]);
  return { isDismissed, dismiss };
}
