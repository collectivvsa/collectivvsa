// Remembers in this browser's local storage which reporter replies this operator has seen, per report
// case. It holds only the case reference and the time of the latest reply seen.
import { useCallback, useState } from 'react';

const KEY = 'reports-followup-seen';

type SeenMap = Record<string, string>;

function read(): SeenMap {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as SeenMap) : {};
  } catch {
    return {};
  }
}

export function useFollowupSeen() {
  const [seen, setSeen] = useState<SeenMap>(read);

  const markSeen = useCallback((ref: string, lastReplyAt: string | null) => {
    if (!lastReplyAt) return;
    setSeen((prev) => {
      if (prev[ref] && prev[ref] >= lastReplyAt) return prev;
      const next = { ...prev, [ref]: lastReplyAt };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
      }
      return next;
    });
  }, []);

  const hasNew = useCallback(
    (ref: string, lastReplyAt: string | null) => !!lastReplyAt && (seen[ref] ?? '') < lastReplyAt,
    [seen],
  );

  return { hasNew, markSeen };
}
