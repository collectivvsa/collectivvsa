// A bounded window over a paged list, used by the Data tab: at most 100 rows are held in memory, with the
// cursors to fetch dropped pages again.
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';

export const MAX_WINDOW_ROWS = 100;

export const MAX_TRAIL_CURSORS = 200;

export interface LoadedRange {
  cursors: (string | null)[];
  rows: number;
}

export interface LoadedPage<T> {
  at: string | null;
  rows: T[];
  next: string | null;
  hasMore: boolean;
}

export interface FetchedPage<T> {
  rows: T[];
  cursor: string | null;
  hasMore: boolean;
}

export interface WindowState<T> {
  pages: LoadedPage<T>[];
  trail: (string | null)[];
  rowsAbove: number;
  trailTruncated: boolean;
  loading: 'more' | 'earlier' | null;
  error: unknown;
}

export type WindowAction<T> =
  | { type: 'seed'; page: LoadedPage<T> }
  | { type: 'opened'; page: LoadedPage<T>; behind: LoadedRange }
  | { type: 'loading'; which: 'more' | 'earlier' }
  | { type: 'failed'; error: unknown }
  | { type: 'appended'; at: string | null; page: FetchedPage<T> }
  | { type: 'prepended'; at: string | null; page: FetchedPage<T> };

export function emptyWindow<T>(): WindowState<T> {
  return { pages: [], trail: [], rowsAbove: 0, trailTruncated: false, loading: null, error: null };
}

function rowCount<T>(pages: LoadedPage<T>[]): number {
  return pages.reduce((n, p) => n + p.rows.length, 0);
}

export function windowReducer<T>(state: WindowState<T>, action: WindowAction<T>): WindowState<T> {
  switch (action.type) {
    case 'seed':
      return { ...emptyWindow<T>(), pages: [action.page] };

    case 'opened': {
      const over = action.behind.cursors.length - MAX_TRAIL_CURSORS;
      return {
        ...emptyWindow<T>(),
        pages: [action.page],
        trail: over > 0 ? action.behind.cursors.slice(over) : action.behind.cursors,
        rowsAbove: action.behind.rows,
        trailTruncated: over > 0,
      };
    }

    case 'loading':
      return { ...state, loading: action.which, error: null };

    case 'failed':
      return { ...state, loading: null, error: action.error };

    case 'appended': {
      const pages = [
        ...state.pages,
        { at: action.at, rows: action.page.rows, next: action.page.cursor, hasMore: action.page.hasMore },
      ];
      let trail = state.trail;
      let rowsAbove = state.rowsAbove;
      let trailTruncated = state.trailTruncated;
      while (pages.length > 1 && rowCount(pages) > MAX_WINDOW_ROWS) {
        const gone = pages.shift();
        if (!gone) break;
        rowsAbove += gone.rows.length;
        trail = [...trail, gone.at];
        if (trail.length > MAX_TRAIL_CURSORS) {
          trail = trail.slice(trail.length - MAX_TRAIL_CURSORS);
          trailTruncated = true;
        }
      }
      return { ...state, pages, trail, rowsAbove, trailTruncated, loading: null, error: null };
    }

    case 'prepended': {
      const below = state.pages[0];
      const pages: LoadedPage<T>[] = [
        {
          at: action.at,
          rows: action.page.rows,
          next: below ? below.at : action.page.cursor,
          hasMore: below ? true : action.page.hasMore,
        },
        ...state.pages,
      ];
      const trail = state.trail.slice(0, -1);
      const rowsAbove = Math.max(0, state.rowsAbove - action.page.rows.length);
      while (pages.length > 1 && rowCount(pages) > MAX_WINDOW_ROWS) {
        const gone = pages.pop();
        const last = pages[pages.length - 1];
        if (!gone || !last) break;
        pages[pages.length - 1] = { ...last, next: gone.at, hasMore: true };
      }
      return { ...state, pages, trail, rowsAbove, loading: null, error: null };
    }
  }
}

export interface WindowedPages<T> {
  rows: T[];
  hasMore: boolean;
  hasEarlier: boolean;
  rowsAbove: number;
  range: { from: number; to: number };
  trailTruncated: boolean;
  loading: 'more' | 'earlier' | null;
  error: unknown;
  loadMore: () => void;
  loadEarlier: () => void;
  reset: () => void;
  openAt: (cursor: string | null, behind?: LoadedRange) => Promise<void>;
}

export function useWindowedPages<T>(
  first: FetchedPage<T> | null,
  fetchPage: (cursor: string | null) => Promise<FetchedPage<T>>,
): WindowedPages<T> {
  const [state, dispatch] = useReducer(windowReducer<T>, undefined, emptyWindow<T>);

  const untouched = state.pages.length <= 1 && state.trail.length === 0 && state.rowsAbove === 0;
  const firstRows = first?.rows;
  const firstCursor = first?.cursor ?? null;
  const firstHasMore = first?.hasMore ?? false;
  useEffect(() => {
    if (!firstRows || !untouched) return;
    dispatch({ type: 'seed', page: { at: null, rows: firstRows, next: firstCursor, hasMore: firstHasMore } });
  }, [firstRows, firstCursor, firstHasMore, untouched]);

  const last = state.pages[state.pages.length - 1];
  const lastNext = last?.next ?? null;
  const lastHasMore = Boolean(last?.hasMore);
  const busy = state.loading !== null;
  const loadMore = useCallback(() => {
    if (busy || !lastHasMore || !lastNext) return;
    dispatch({ type: 'loading', which: 'more' });
    fetchPage(lastNext).then(
      (page) => dispatch({ type: 'appended', at: lastNext, page }),
      (error) => dispatch({ type: 'failed', error }),
    );
  }, [busy, fetchPage, lastHasMore, lastNext]);

  const hasEarlier = state.trail.length > 0;
  const earlier = hasEarlier ? (state.trail[state.trail.length - 1] ?? null) : null;
  const loadEarlier = useCallback(() => {
    if (busy || !hasEarlier) return;
    dispatch({ type: 'loading', which: 'earlier' });
    fetchPage(earlier).then(
      (page) => dispatch({ type: 'prepended', at: earlier, page }),
      (error) => dispatch({ type: 'failed', error }),
    );
  }, [busy, earlier, fetchPage, hasEarlier]);

  const reset = useCallback(() => {
    if (!firstRows) return;
    dispatch({ type: 'seed', page: { at: null, rows: firstRows, next: firstCursor, hasMore: firstHasMore } });
  }, [firstCursor, firstHasMore, firstRows]);

  const openAt = useCallback(
    async (cursor: string | null, behind?: LoadedRange) => {
      const page = await fetchPage(cursor);
      const landed: LoadedPage<T> = { at: cursor, rows: page.rows, next: page.cursor, hasMore: page.hasMore };
      dispatch({ type: 'opened', page: landed, behind: behind ?? { cursors: [], rows: 0 } });
    },
    [fetchPage],
  );

  const rows = state.pages.flatMap((p) => p.rows);
  return {
    rows,
    hasMore: lastHasMore,
    hasEarlier,
    rowsAbove: state.rowsAbove,
    range: rows.length ? { from: state.rowsAbove + 1, to: state.rowsAbove + rows.length } : { from: 0, to: 0 },
    trailTruncated: state.trailTruncated,
    loading: state.loading,
    error: state.error,
    loadMore,
    loadEarlier,
    reset,
    openAt,
  };
}

export interface MovedWindowMark {
  windowMoved?: boolean;
}

// While the reader has moved a list past its first page, a refetch keeps the rows they are reading and
// updates only its counts.
export function keepMovedWindow<T extends { pagination?: unknown }>(held: (T & MovedWindowMark) | undefined, fresh: T, rowsKey: keyof T): T & MovedWindowMark {
  if (!held?.windowMoved) return fresh;
  return { ...fresh, [rowsKey]: held[rowsKey], pagination: held.pagination, windowMoved: true };
}

export function useWindowedCache<T>({
  rows,
  nextCursor,
  hasMore,
  fetchPage,
  write,
}: {
  rows: T[];
  nextCursor: string | null;
  hasMore: boolean;
  fetchPage: (cursor: string | null) => Promise<FetchedPage<T>>;
  write: (next: { rows: T[]; cursor: string | null; hasMore: boolean; moved: boolean }) => void;
}) {
  const [pages, setPages] = useState<{ at: string | null; size: number }[]>([]);
  const [trail, setTrail] = useState<(string | null)[]>([]);
  const [rowsAbove, setRowsAbove] = useState(0);
  const [trailTruncated, setTrailTruncated] = useState(false);
  const [loading, setLoading] = useState<'more' | 'earlier' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const busy = useRef(false);

  const loadMore = useCallback(async () => {
    if (busy.current || !hasMore || !nextCursor) return;
    busy.current = true;
    setLoading('more');
    setError(null);
    try {
      const page = await fetchPage(nextCursor);
      const held = pages.length ? pages : [{ at: null, size: rows.length }];
      const grown = [...held, { at: nextCursor, size: page.rows.length }];
      let merged = [...rows, ...page.rows];
      let dropped = trail;
      let above = rowsAbove;
      let truncated = trailTruncated;
      while (grown.length > 1 && merged.length > MAX_WINDOW_ROWS) {
        const gone = grown.shift();
        if (!gone) break;
        merged = merged.slice(gone.size);
        above += gone.size;
        dropped = [...dropped, gone.at];
        if (dropped.length > MAX_TRAIL_CURSORS) {
          dropped = dropped.slice(dropped.length - MAX_TRAIL_CURSORS);
          truncated = true;
        }
      }
      setPages(grown);
      setTrail(dropped);
      setRowsAbove(above);
      setTrailTruncated(truncated);
      write({ rows: merged, cursor: page.cursor, hasMore: page.hasMore, moved: true });
    } catch (e) {
      setError(e);
    } finally {
      busy.current = false;
      setLoading(null);
    }
  }, [fetchPage, hasMore, nextCursor, pages, rows, rowsAbove, trail, trailTruncated, write]);

  const loadEarlier = useCallback(async () => {
    if (busy.current || trail.length === 0) return;
    const at = trail[trail.length - 1] ?? null;
    busy.current = true;
    setLoading('earlier');
    setError(null);
    try {
      const page = await fetchPage(at);
      const grown = [{ at, size: page.rows.length }, ...pages];
      let merged = [...page.rows, ...rows];
      let cursor = nextCursor;
      let more = hasMore;
      while (grown.length > 1 && merged.length > MAX_WINDOW_ROWS) {
        const gone = grown.pop();
        if (!gone) break;
        merged = merged.slice(0, merged.length - gone.size);
        cursor = gone.at;
        more = true;
      }
      setPages(grown);
      setTrail(trail.slice(0, -1));
      setRowsAbove((n) => Math.max(0, n - page.rows.length));
      write({ rows: merged, cursor, hasMore: more, moved: trail.length > 1 || grown.length > 1 });
    } catch (e) {
      setError(e);
    } finally {
      busy.current = false;
      setLoading(null);
    }
  }, [fetchPage, hasMore, nextCursor, pages, rows, trail, write]);

  const reset = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading('earlier');
    setError(null);
    try {
      const page = await fetchPage(null);
      setPages([{ at: null, size: page.rows.length }]);
      setTrail([]);
      setRowsAbove(0);
      setTrailTruncated(false);
      write({ rows: page.rows, cursor: page.cursor, hasMore: page.hasMore, moved: false });
    } catch (e) {
      setError(e);
    } finally {
      busy.current = false;
      setLoading(null);
    }
  }, [fetchPage, write]);

  return {
    loadMore,
    loadEarlier,
    reset,
    hasEarlier: trail.length > 0,
    trailTruncated,
    rowsAbove,
    range: rows.length ? { from: rowsAbove + 1, to: rowsAbove + rows.length } : { from: 0, to: 0 },
    loading,
    error,
  };
}
