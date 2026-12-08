// How many Data tab folders sit in each row, by screen width. Layout only.
import { useEffect, useState } from 'react';

export interface ShelfGrid {
  perRow: number;
  maxRows: number;
}

export const SHELF_WIDE: ShelfGrid = { perRow: 5, maxRows: 4 };

export const SHELF_NARROW: ShelfGrid = { perRow: 4, maxRows: 5 };

export function shelfRowSizes(total: number, grid: ShelfGrid): number[] {
  const rowCount = Math.min(grid.maxRows, Math.max(1, Math.ceil(total / grid.perRow)));
  const base = Math.floor(total / rowCount);
  const rem = total % rowCount;
  return Array.from({ length: rowCount }, (_, r) => base + (r < rem ? 1 : 0));
}

const NARROW_QUERY = '(max-width: 640px)';

export function useShelfGrid(): ShelfGrid {
  return useNarrowScreen() ? SHELF_NARROW : SHELF_WIDE;
}

export function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_QUERY).matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(NARROW_QUERY);
    const onChange = (e: MediaQueryListEvent) => setNarrow(e.matches);
    setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return narrow;
}
