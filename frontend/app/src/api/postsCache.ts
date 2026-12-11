// The posts held in memory for each channel (general feed, organizers' room, Verified chat), in separate
// caches so a post never shows in the wrong channel. At most 150 per channel are kept.
import type { QueryClient } from '@tanstack/react-query';
import type { Post } from './types';
import { inChannel, isSittingOrganizerPost, type ListPostsOptions, type PostHead } from './posts';
import { askAgain } from './askAgain';

export type FeedChannel = 'feed' | 'room' | 'verified';

export const FEED_CHANNELS: FeedChannel[] = ['feed', 'room', 'verified'];

export function invalidateAllChannels(queryClient: QueryClient, initiativeId: string): void {
  for (const channel of FEED_CHANNELS) {
    void queryClient.invalidateQueries({ queryKey: postsQueryKey(initiativeId, channel) });
  }
}

export function invalidateAllPostLists(queryClient: QueryClient): void {
  for (const root of ['posts', 'room-posts', 'verified-posts']) {
    void queryClient.invalidateQueries({ queryKey: [root] });
  }
}

export function postsQueryKey(initiativeId: string, channel: FeedChannel = 'feed'): [string, string] {
  return [channel === 'room' ? 'room-posts' : channel === 'verified' ? 'verified-posts' : 'posts', initiativeId];
}

export function channelForAudience(audience: 'all' | 'leads' | 'verified'): FeedChannel {
  return audience === 'leads' ? 'room' : audience === 'verified' ? 'verified' : 'feed';
}

export const MAX_CACHED_POSTS = 150;

export function capPosts(list: Post[], keep: 'newest' | 'oldest' = 'newest'): Post[] {
  if (list.length <= MAX_CACHED_POSTS) return list;
  const byAge = [...list].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  return keep === 'newest' ? byAge.slice(byAge.length - MAX_CACHED_POSTS) : byAge.slice(0, MAX_CACHED_POSTS);
}

export async function fetchNewestPage(
  queryClient: QueryClient,
  initiativeId: string,
  channel: FeedChannel,
  fetchPage: () => Promise<Post[]>,
): Promise<Post[]> {
  const page = await fetchPage();
  const cached = queryClient.getQueryData<Post[]>(postsQueryKey(initiativeId, channel)) ?? [];
  if (!page.length || !cached.length) return page;
  const oldestFresh = page.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b)).createdAt;
  const inPage = new Set(page.map((post) => post.id));
  const history = cached.filter((post) => post.createdAt < oldestFresh && !inPage.has(post.id));
  return history.length ? capPosts([...page, ...history]) : page;
}

export const HELD_CHECK_LIMIT = 200;
const SINGLE_FETCHES = 5;
const NIL_ID = '00000000-0000-0000-0000-000000000000';

function fetchOne(page: (opts: ListPostsOptions) => Promise<Post[]>, at: { id: string; createdAt: string }): Promise<Post[]> {
  return page({ limit: 3, before: { createdAt: new Date(Date.parse(at.createdAt) + 1).toISOString(), id: at.id } });
}

function byMoment(a: { createdAt: string; id: string }, b: { createdAt: string; id: string }): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// After a dropped connection, the posts the page holds are checked against the server's ids and edit
// times: one deleted or withheld meanwhile is taken off the screen, one edited is fetched again.
export async function refreshHeldPosts(
  queryClient: QueryClient,
  initiativeId: string,
  channel: FeedChannel,
  fetch: { heads: (opts: ListPostsOptions) => Promise<PostHead[]>; page: (opts: ListPostsOptions) => Promise<Post[]> },
): Promise<void> {
  const held = queryClient.getQueryData<Post[]>(postsQueryKey(initiativeId, channel));
  if (!held || held.length === 0) return;
  let oldest = held[0]!;
  let newest = held[0]!;
  for (const post of held) {
    if (byMoment(post, oldest) < 0) oldest = post;
    if (byMoment(post, newest) > 0) newest = post;
  }
  const from = { createdAt: new Date(Date.parse(oldest.createdAt) - 1).toISOString(), id: NIL_ID };
  let heads: PostHead[];
  try {
    heads = await fetch.heads({ limit: HELD_CHECK_LIMIT, after: from });
  } catch {
    return;
  }
  const live = new Map(heads.map((head) => [head.id, head]));
  const last = heads.length >= HELD_CHECK_LIMIT ? heads.reduce((a, b) => (byMoment(a, b) >= 0 ? a : b)) : null;
  const heldIds = new Set(held.map((post) => post.id));

  for (const post of held) {
    if ((last === null || byMoment(post, last) <= 0) && !live.has(post.id)) removePostFromCache(queryClient, initiativeId, post.id, channel);
  }
  const wanted = [
    ...held.filter((post) => {
      const head = live.get(post.id);
      return head !== undefined && (head.editedAt ?? null) !== (post.editedAt ?? null);
    }),
    ...heads.filter((head) => !heldIds.has(head.id) && byMoment(head, oldest) > 0 && byMoment(head, newest) < 0),
  ].map((post) => live.get(post.id)!);
  if (wanted.length === 0) return;

  let fresh: Post[];
  try {
    fresh = wanted.length <= SINGLE_FETCHES ? (await Promise.all(wanted.map((head) => fetchOne(fetch.page, head)))).flat() : await fetch.page({ limit: HELD_CHECK_LIMIT, after: from });
  } catch {
    return;
  }
  const wantedIds = new Set(wanted.map((head) => head.id));
  for (const post of fresh) {
    if (!wantedIds.has(post.id)) continue;
    wantedIds.delete(post.id);
    if (heldIds.has(post.id)) replacePostInCache(queryClient, initiativeId, post, channel);
    else prependPostIfNew(queryClient, initiativeId, post, channel);
  }
}

// A withheld post put back by the operators appears again in a chat that holds the stretch it sits in.
export async function restoreHeldPost(
  queryClient: QueryClient,
  initiativeId: string,
  channel: FeedChannel,
  restored: { postId: string; createdAt: string },
  page: (opts: ListPostsOptions) => Promise<Post[]>,
): Promise<void> {
  const held = queryClient.getQueryData<Post[]>(postsQueryKey(initiativeId, channel));
  if (!held || held.length === 0 || held.some((post) => post.id === restored.postId)) return;
  const at = { id: restored.postId, createdAt: restored.createdAt };
  if (!held.some((post) => byMoment(post, at) < 0) || !held.some((post) => byMoment(post, at) > 0)) return;
  let fresh: Post[];
  try {
    fresh = await fetchOne(page, at);
  } catch {
    return;
  }
  const post = fresh.find((p) => p.id === restored.postId);
  if (post) prependPostIfNew(queryClient, initiativeId, post, channel);
}

// A post whose reader-specific view changed is fetched again by an app that holds it.
export async function refreshHeldPost(
  queryClient: QueryClient,
  initiativeId: string,
  channel: FeedChannel,
  changed: { postId: string; createdAt: string },
  page: (opts: ListPostsOptions) => Promise<Post[]>,
): Promise<void> {
  const held = queryClient.getQueryData<Post[]>(postsQueryKey(initiativeId, channel));
  if (!held?.some((post) => post.id === changed.postId)) return;
  let fresh: Post[];
  try {
    fresh = await fetchOne(page, { id: changed.postId, createdAt: changed.createdAt });
  } catch {
    return;
  }
  const post = fresh.find((p) => p.id === changed.postId);
  if (post) replacePostInCache(queryClient, initiativeId, post, channel);
}

export function prependPostIfNew(queryClient: QueryClient, initiativeId: string, incoming: Post, channel: FeedChannel = 'feed'): void {
  const post = inChannel(incoming, channel);
  let added = false;
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) => {
    if (!old) {
      added = true;
      return [post];
    }
    if (old.some((existing) => existing.id === post.id)) return old;
    added = true;
    return capPosts([post, ...old]);
  });
  if (added) shiftReplyCount(queryClient, initiativeId, post.replyTo?.id, +1, channel);
}

function shiftReplyCount(
  queryClient: QueryClient,
  initiativeId: string,
  parentId: string | undefined,
  delta: 1 | -1,
  channel: FeedChannel,
): void {
  if (!parentId) return;
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
    old?.map((p) => (p.id === parentId ? { ...p, replyCount: Math.max(0, (p.replyCount ?? 0) + delta) } : p)),
  );
  askAgain(queryClient, ['post-replies']);
}

export function removePostFromCache(queryClient: QueryClient, initiativeId: string, postId: string, channel: FeedChannel = 'feed'): void {
  const parentId = queryClient
    .getQueryData<Post[]>(postsQueryKey(initiativeId, channel))
    ?.find((post) => post.id === postId)?.replyTo?.id;
  let removed = false;
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) => {
    if (!old) return old;
    const next = old.filter((post) => post.id !== postId);
    removed = next.length !== old.length;
    return next;
  });
  if (removed) shiftReplyCount(queryClient, initiativeId, parentId, -1, channel);
}

// A change to a post reaches every copy of it the screen holds: the chat's list, an open list of replies,
// and the quoted post above a reply.
function patchCopies(queryClient: QueryClient, channel: FeedChannel, postId: string, patch: (post: Post) => Post): void {
  queryClient.setQueriesData<Post[]>({ queryKey: ['post-replies', channel] }, (old) =>
    Array.isArray(old) ? old.map((p) => (p.id === postId ? patch(p) : p)) : old,
  );
  queryClient.setQueryData<Post>(['post', channel, postId], (old) => (old ? patch(old) : old));
}

export function replacePostInCache(queryClient: QueryClient, initiativeId: string, incoming: Post, channel: FeedChannel = 'feed'): void {
  const post = inChannel(incoming, channel);
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
    old ? old.map((existing) => (existing.id === post.id ? { ...existing, ...post } : existing)) : old,
  );
  patchCopies(queryClient, channel, post.id, (existing) => ({ ...existing, ...post }));
}

// A live count update changes only the number, never whether this reader agreed.
export function setAgreeCount(queryClient: QueryClient, initiativeId: string, postId: string, count: number, channel: FeedChannel = 'feed'): void {
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
    old ? old.map((post) => (post.id === postId ? { ...post, agreeCount: count } : post)) : old,
  );
  patchCopies(queryClient, channel, postId, (post) => ({ ...post, agreeCount: count }));
}

export function patchOrganizerPostAvatars(
  queryClient: QueryClient,
  initiativeId: string,
  patch: { authorAvatar?: string; authorEmblem?: string | null },
  channel: FeedChannel = 'feed'): void {
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
    old ? old.map((post) => (isSittingOrganizerPost(post) ? { ...post, ...patch } : post)) : old,
  );
}

export function patchParticipantPostAvatars(
  queryClient: QueryClient,
  initiativeId: string,
  handle: string,
  authorAvatar: string,
  channel: FeedChannel = 'feed'): void {
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
    old
      ? old.map((post) =>
          post.authorType === 'participant' && post.authorHandle === handle ? { ...post, authorAvatar } : post,
        )
      : old,
  );
}

export function setOrganizerAgreed(
  queryClient: QueryClient,
  initiativeId: string,
  postId: string,
  organizerAgreed: boolean,
  channel: FeedChannel = 'feed'): void {
  queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
    old ? old.map((post) => (post.id === postId ? { ...post, organizerAgreed } : post)) : old,
  );
  patchCopies(queryClient, channel, postId, (post) => ({ ...post, organizerAgreed }));
}
