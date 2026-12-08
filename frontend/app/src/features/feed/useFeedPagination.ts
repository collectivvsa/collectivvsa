// Loads one channel's posts in pages of 40 as the reader scrolls, or the stretch around a post being
// jumped to. They are held in this page's memory, at most 150 at a time.
import { useCallback, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { listPosts, listRoomPosts, listVerifiedPosts } from '../../api/posts';
import { capPosts, MAX_CACHED_POSTS, postsQueryKey, type FeedChannel } from '../../api/postsCache';
import type { Post } from '../../api/types';

const PAGE_SIZE = 40;

type Cursor = { createdAt: string; id: string };

const MAX_LOADED = MAX_CACHED_POSTS;

const WINDOW_BEFORE = 30;
const WINDOW_AFTER = 10;

export function useFeedPagination(
  initiativeId: string,
  channel: FeedChannel = 'feed',
): {
  loadOlder: () => Promise<void>;
  loadNewer: () => Promise<void>;
  loadAround: (target: Cursor) => Promise<void>;
  loadNewest: () => Promise<void>;
  hasMore: boolean;
  hasNewer: boolean;
  isLoadingOlder: boolean;
  isLoadingNewer: boolean;
} {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [hasMore, setHasMore] = useState(true);
  const [hasNewer, setHasNewer] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [isLoadingNewer, setIsLoadingNewer] = useState(false);
  const inFlight = useRef(false);

  const key = postsQueryKey(initiativeId, channel);
  const fetchPage = channel === 'room' ? listRoomPosts : channel === 'verified' ? listVerifiedPosts : listPosts;

  const edges = useCallback(() => {
    const current = queryClient.getQueryData<Post[]>(key) ?? [];
    if (current.length === 0) return undefined;
    let oldest = current[0]!;
    let newest = current[0]!;
    for (const post of current) {
      if (post.createdAt < oldest.createdAt) oldest = post;
      if (post.createdAt > newest.createdAt) newest = post;
    }
    return { oldest, newest };
  }, [key, queryClient]);

  const merge = useCallback(
    (page: Post[], drop: 'newest' | 'oldest') => {
      if (page.length === 0) return;
      queryClient.setQueryData<Post[]>(key, (existing) => {
        const seen = new Set((existing ?? []).map((p) => p.id));
        const fresh = page.filter((p) => !seen.has(p.id));
        const merged = fresh.length ? [...(existing ?? []), ...fresh] : (existing ?? []);
        if (merged.length <= MAX_LOADED) return merged;
        if (drop === 'newest') setHasNewer(true);
        else setHasMore(true);
        return capPosts(merged, drop === 'newest' ? 'oldest' : 'newest');
      });
    },
    [key, queryClient],
  );

  const run = useCallback(
    async (which: 'older' | 'newer', work: () => Promise<void>) => {
      if (inFlight.current) return;
      inFlight.current = true;
      const setLoading = which === 'older' ? setIsLoadingOlder : setIsLoadingNewer;
      setLoading(true);
      try {
        await work();
      } catch {
      } finally {
        inFlight.current = false;
        setLoading(false);
      }
    },
    [],
  );

  const loadOlder = useCallback(async () => {
    if (!hasMore) return;
    const at = edges();
    if (!at) return;
    await run('older', async () => {
      const older = await fetchPage(authFetch, initiativeId, {
        limit: PAGE_SIZE,
        before: { createdAt: at.oldest.createdAt, id: at.oldest.id },
      });
      if (older.length < PAGE_SIZE) setHasMore(false);
      merge(older, 'newest');
    });
  }, [authFetch, edges, fetchPage, hasMore, initiativeId, merge, run]);

  const loadNewer = useCallback(async () => {
    if (!hasNewer) return;
    const at = edges();
    if (!at) return;
    await run('newer', async () => {
      const newer = await fetchPage(authFetch, initiativeId, {
        limit: PAGE_SIZE,
        after: { createdAt: at.newest.createdAt, id: at.newest.id },
      });
      if (newer.length < PAGE_SIZE) setHasNewer(false);
      merge(newer, 'oldest');
    });
  }, [authFetch, edges, fetchPage, hasNewer, initiativeId, merge, run]);

  const loadAround = useCallback(
    async (target: Cursor) => {
      await run('older', async () => {
        const justAfter = new Date(Date.parse(target.createdAt) + 1).toISOString();
        const [older, newer] = await Promise.all([
          fetchPage(authFetch, initiativeId, {
            limit: WINDOW_BEFORE,
            before: { createdAt: justAfter, id: target.id },
          }),
          fetchPage(authFetch, initiativeId, {
            limit: WINDOW_AFTER,
            after: { createdAt: target.createdAt, id: target.id },
          }),
        ]);
        const page = [...older, ...newer];
        if (page.length === 0) return;
        flushSync(() => {
          queryClient.setQueryData<Post[]>(key, page);
          setHasMore(older.length === WINDOW_BEFORE);
          setHasNewer(newer.length === WINDOW_AFTER);
        });
      });
    },
    [authFetch, fetchPage, initiativeId, key, queryClient, run],
  );

  const loadNewest = useCallback(async () => {
    await run('newer', async () => {
      const page = await fetchPage(authFetch, initiativeId, { limit: PAGE_SIZE });
      if (page.length === 0) return;
      flushSync(() => {
        queryClient.setQueryData<Post[]>(key, page);
        setHasMore(page.length === PAGE_SIZE);
        setHasNewer(false);
      });
    });
  }, [authFetch, fetchPage, initiativeId, key, queryClient, run]);

  return { loadOlder, loadNewer, loadAround, loadNewest, hasMore, hasNewer, isLoadingOlder, isLoadingNewer };
}
