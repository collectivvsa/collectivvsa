// The posts held in memory for each channel (general feed, organizers' room, Verified chat), in separate
// caches so a post never shows in the wrong channel. At most 150 per channel are kept.
import type { QueryClient } from '@tanstack/react-query';
import type { Post } from './types';
import { inChannel, isSittingOrganizerPost } from './posts';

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
  void queryClient.invalidateQueries({ queryKey: ['post-replies'] });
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
