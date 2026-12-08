// A "last read" time per chat for the operator console's chats, kept only in this browser's local storage
// and never sent.
import { useCallback, useState } from 'react';

const EPOCH = '1970-01-01T00:00:00.000Z';

export function useReadMarker(storageKey: string): { readAt: string; markRead: (iso: string) => void } {
  const [readAt, setReadAt] = useState<string>(() => {
    try {
      return localStorage.getItem(storageKey) ?? EPOCH;
    } catch {
      return EPOCH;
    }
  });

  const markRead = useCallback(
    (iso: string) => {
      setReadAt((prev) => {
        if (!iso || iso <= prev) return prev;
        try {
          localStorage.setItem(storageKey, iso);
        } catch {
        }
        return iso;
      });
    },
    [storageKey],
  );

  return { readAt, markRead };
}

export function peekReadMarker(storageKey: string): string {
  try {
    return localStorage.getItem(storageKey) ?? EPOCH;
  } catch {
    return EPOCH;
  }
}

export function countUnread<T>(items: T[], readAt: string, createdAt: (item: T) => string, isUnread: (item: T) => boolean): number {
  return items.reduce((n, item) => (createdAt(item) > readAt && isUnread(item) ? n + 1 : n), 0);
}
