// Runs a search as batches from the caller's search route, counting how much was searched and how far
// back. It stops at the start of the conversation, at 20 matches, after 40 batches, or when the reader
// stops it.
import { useCallback, useRef, useState } from 'react';
import type { SearchCursor } from '../../api/search';

export const SEARCH_TARGET_MATCHES = 20;

export const SEARCH_MAX_BATCHES = 40;

export interface SearchState<M> {
  query: string;
  matches: M[];
  scanned: number;
  unopened: number;
  scannedBackTo: string | null;
  running: boolean;
  complete: boolean;
  stopped: boolean;
  budgetSpent: boolean;
  error: unknown;
}

const IDLE = {
  query: '',
  matches: [],
  scanned: 0,
  unopened: 0,
  scannedBackTo: null,
  running: false,
  complete: false,
  stopped: false,
  budgetSpent: false,
  error: null,
};

const idleFor = <M,>(): SearchState<M> => ({ ...IDLE, matches: [] as M[] });

export interface SearchBatch<M, C> {
  matches: M[];
  scanned: number;
  unopened?: number;
  scannedBackTo?: string | null;
  cursor: C | null;
}

export type SearchBatchFetcher<M = SearchMatchLike, C = SearchCursor> = (
  query: string,
  cursor: C | null,
) => Promise<SearchBatch<M, C>>;

export interface SearchMatchLike {
  snippet: string;
}

// The term and the results are held in this screen's memory only. A new search abandons the one under way,
// and a batch that returns for it is dropped. Messages this device could not open are counted apart, never
// as searched.
export function useSearch<M extends SearchMatchLike, C = SearchCursor>(fetchBatch: SearchBatchFetcher<M, C>) {
  const [state, setState] = useState<SearchState<M>>(idleFor<M>());
  const run = useRef(0);
  const resume = useRef<C | null>(null);
  const found = useRef(0);

  const loop = useCallback(
    async (token: number, query: string) => {
      for (let batch = 0; run.current === token; batch += 1) {
        if (batch >= SEARCH_MAX_BATCHES) {
          setState((s) => ({ ...s, running: false, budgetSpent: true }));
          return;
        }
        let page;
        try {
          page = await fetchBatch(query, resume.current);
        } catch (error) {
          if (run.current === token) setState((s) => ({ ...s, running: false, error }));
          return;
        }
        if (run.current !== token) return;
        resume.current = page.cursor;
        found.current += page.matches.length;
        const done = page.cursor === null || page.scanned === 0 || found.current >= SEARCH_TARGET_MATCHES;
        setState((s) => ({
          ...s,
          matches: [...s.matches, ...page.matches],
          scanned: s.scanned + page.scanned - (page.unopened ?? 0),
          unopened: s.unopened + (page.unopened ?? 0),
          scannedBackTo: page.scannedBackTo ?? s.scannedBackTo,
          complete: page.cursor === null,
          running: !done,
        }));
        if (done) return;
      }
    },
    [fetchBatch],
  );

  const start = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      run.current += 1;
      resume.current = null;
      found.current = 0;
      if (trimmed.length < 2) {
        setState({ ...idleFor<M>(), query: trimmed });
        return;
      }
      setState({ ...idleFor<M>(), query: trimmed, running: true });
      void loop(run.current, trimmed);
    },
    [loop],
  );

  const stop = useCallback(() => {
    run.current += 1;
    setState((s) => (s.running ? { ...s, running: false, stopped: true } : s));
  }, []);

  const resumeSearch = useCallback(() => {
    if (state.running || state.complete || !state.query) return;
    run.current += 1;
    found.current = 0;
    setState((s) => ({ ...s, running: true, stopped: false, budgetSpent: false, error: null }));
    void loop(run.current, state.query);
  }, [loop, state.complete, state.query, state.running]);

  const clear = useCallback(() => {
    run.current += 1;
    resume.current = null;
    found.current = 0;
    setState(idleFor<M>());
  }, []);

  return { ...state, start, stop, resume: resumeSearch, clear };
}
