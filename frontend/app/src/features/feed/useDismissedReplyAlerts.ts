// Which reply marks this member dismissed, by reply ID per group, kept only in this browser's local
// storage and never sent. Every session change removes them.
import { useCallback, useState } from 'react';

const storageKey = (initiativeId: string) => `dismissed:reply-alerts:${initiativeId}`;

function load(initiativeId: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey(initiativeId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

export function useDismissedReplyAlerts(initiativeId: string): {
  isDismissed: (id: string) => boolean;
  dismiss: (id: string) => void;
} {
  const [dismissed, setDismissed] = useState<Set<string>>(() => load(initiativeId));

  const dismiss = useCallback(
    (id: string) => {
      setDismissed((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        try {
          localStorage.setItem(storageKey(initiativeId), JSON.stringify([...next]));
        } catch {
        }
        return next;
      });
    },
    [initiativeId],
  );

  const isDismissed = useCallback((id: string) => dismissed.has(id), [dismissed]);
  return { isDismissed, dismiss };
}
