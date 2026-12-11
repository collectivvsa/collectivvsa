// Posts in the general feed, the organizers' room and the Verified chat: listing, writing, editing,
// replies, polls, agreeing, reporting and muting. Message text can be sent sealed in the browser.
import type { Fetcher } from './client';
import type { FeedChannel } from './postsCache';
import type { AgreeResult, CreatePostParams, Post, PostAuthorType, RoomMeetingView, SubmitPollResponseResult, PollAnswers } from './types';
import type { SealedName } from './types';

export function isSittingOrganizerPost(post: { authorType: PostAuthorType; fromEarlierOrganizer?: boolean }): boolean {
  return post.authorType === 'organizer' && !post.fromEarlierOrganizer;
}

export interface ListPostsOptions {
  limit?: number;
  before?: { createdAt: string; id: string };
  after?: { createdAt: string; id: string };
}

function cursorParams(params: URLSearchParams, opts?: ListPostsOptions): void {
  if (opts?.limit) params.set('limit', String(opts.limit));
  if (opts?.before) {
    params.set('beforeCreatedAt', opts.before.createdAt);
    params.set('beforeId', opts.before.id);
  }
  if (opts?.after) {
    params.set('afterCreatedAt', opts.after.createdAt);
    params.set('afterId', opts.after.id);
  }
}

// Every post listed in a channel is treated as that channel's, so it opens, and is sealed again, only with
// that channel's keys.
export function inChannel(post: Post, channel: FeedChannel): Post {
  const audience = channel === 'room' ? 'leads' : channel === 'verified' ? 'verified' : 'all';
  return post.audience === audience ? post : { ...post, audience };
}

export function listPosts(fetcher: Fetcher, initiativeId: string, opts?: ListPostsOptions) {
  const params = new URLSearchParams();
  cursorParams(params, opts);
  const qs = params.toString();
  return fetcher<Post[]>(`/initiatives/${initiativeId}/posts${qs ? `?${qs}` : ''}`).then((posts) => posts.map((p) => inChannel(p, 'feed')));
}

export interface PostHead {
  id: string;
  createdAt: string;
  editedAt: string | null;
}

const CHANNEL_PATH: Record<FeedChannel, string> = { feed: 'posts', room: 'room/posts', verified: 'verified/posts' };

// The ids and edit times of a stretch of one channel, which an app back from a dropped connection compares
// with the posts it holds. Never the posts' words.
export async function listPostHeads(fetcher: Fetcher, initiativeId: string, channel: FeedChannel, opts: ListPostsOptions): Promise<PostHead[]> {
  const params = new URLSearchParams();
  cursorParams(params, opts);
  params.set('heads', 'true');
  const answer = await fetcher<{ heads: PostHead[] } | null>(`/initiatives/${initiativeId}/${CHANNEL_PATH[channel]}?${params.toString()}`);
  if (answer == null || !Array.isArray(answer.heads)) throw new Error('heads_unavailable');
  return answer.heads;
}

export function createPost(fetcher: Fetcher, initiativeId: string, params: CreatePostParams) {
  return fetcher<Post>(`/initiatives/${initiativeId}/posts`, { body: params });
}

// The organizers' room has its own addresses, which the server refuses to anyone who is not a lead.
export function listRoomPosts(fetcher: Fetcher, initiativeId: string, opts?: ListPostsOptions) {
  const params = new URLSearchParams();
  cursorParams(params, opts);
  const qs = params.toString();
  return fetcher<Post[]>(`/initiatives/${initiativeId}/room/posts${qs ? `?${qs}` : ''}`).then((posts) => posts.map((p) => inChannel(p, 'room')));
}

export function createRoomPost(
  fetcher: Fetcher,
  initiativeId: string,
  params: (
    | { content: string }
    | { contentSealed: string; mentions: string[]; frankingTag: string; authorKey?: string }
  ) & { replyToId?: string; meeting?: { at: string; mode: 'in_person' | 'virtual'; where: string } | { at: string; mode: 'in_person' | 'virtual'; whereSealed: string } },
) {
  return fetcher<Post>(`/initiatives/${initiativeId}/room/posts`, { body: params });
}

// The Verified chat has its own addresses too, for the organizing team and the members it verified in
// person.
export function listVerifiedPosts(fetcher: Fetcher, initiativeId: string, opts?: ListPostsOptions) {
  const params = new URLSearchParams();
  cursorParams(params, opts);
  const qs = params.toString();
  return fetcher<Post[]>(`/initiatives/${initiativeId}/verified/posts${qs ? `?${qs}` : ''}`).then((posts) => posts.map((p) => inChannel(p, 'verified')));
}

export function createVerifiedPost(
  fetcher: Fetcher,
  initiativeId: string,
  params: {
    type: 'update' | 'poll';
    content?: string;
    question?: string;
    options?: string[];
    closesAt?: string;
    replyToId?: string;
    answers?: PollAnswers;
    maxChoices?: number;
  },
) {
  return fetcher<Post>(`/initiatives/${initiativeId}/verified/posts`, { body: params });
}

export function answerRoomMeeting(fetcher: Fetcher, postId: string, answer: 'yes' | 'no') {
  return fetcher<{ roomMeeting: RoomMeetingView }>(`/posts/${postId}/room-meeting/answer`, { method: 'POST', body: { answer } });
}

export function getPost(fetcher: Fetcher, postId: string) {
  return fetcher<Post>(`/posts/${postId}`);
}

export function getReplies(fetcher: Fetcher, postId: string) {
  return fetcher<Post[]>(`/posts/${postId}/replies`);
}

export type PollAnswer =
  | { optionValue: string }
  | { optionValues: string[] }
  | { optionIndex: number }
  | { optionIndexes: number[] }
  | { scores: number[] };

export function submitPollResponse(fetcher: Fetcher, postId: string, answer: PollAnswer) {
  return fetcher<SubmitPollResponseResult>(`/posts/${postId}/responses`, { body: answer });
}

export function deletePost(fetcher: Fetcher, postId: string) {
  return fetcher<void>(`/posts/${postId}/delete`, { method: 'POST' });
}

export function editPost(fetcher: Fetcher, postId: string, content: string, expectedEditedAt: string | null) {
  return fetcher<Post>(`/posts/${postId}/edit`, { body: { content, expectedEditedAt } });
}

// A sealed message is edited only with sealed text, the names found in it and a new franking tag.
export function editSealedPost(
  fetcher: Fetcher,
  postId: string,
  sealed: { contentSealed: string; mentions: string[]; frankingTag: string; authorKey?: string; sealedParent?: string },
  expectedEditedAt: string | null,
) {
  return fetcher<Post>(`/posts/${postId}/edit`, {
    body: {
      contentSealed: sealed.contentSealed,
      mentions: sealed.mentions,
      frankingTag: sealed.frankingTag,
      ...(sealed.authorKey ? { authorKey: sealed.authorKey } : {}),
      ...(sealed.sealedParent !== undefined ? { sealedParent: sealed.sealedParent } : {}),
      expectedEditedAt,
    },
  });
}

export function agreePost(fetcher: Fetcher, postId: string) {
  return fetcher<AgreeResult>(`/posts/${postId}/agree`, { method: 'POST' });
}

export function unagreePost(fetcher: Fetcher, postId: string) {
  return fetcher<AgreeResult>(`/posts/${postId}/unagree`, { method: 'POST' });
}

export function endorsePost(fetcher: Fetcher, postId: string) {
  return fetcher<AgreeResult>(`/posts/${postId}/endorse`, { method: 'POST' });
}

export function unendorsePost(fetcher: Fetcher, postId: string) {
  return fetcher<AgreeResult>(`/posts/${postId}/unendorse`, { method: 'POST' });
}

export type ReportReason = 'illegal_csam' | 'illegal_other' | 'harassment' | 'copyright' | 'spam' | 'other';

// A report sends the reason and an optional note. For a sealed message it adds the text as this app opened
// it, and the key that lets the server check that copy against the writer's tag.
export function reportPost(
  fetcher: Fetcher,
  postId: string,
  params: { reason: ReportReason; note?: string; reportedText?: string; frankingKey?: string },
) {
  return fetcher<{ ok: true }>(`/posts/${postId}/report`, { body: params });
}

export function muteParticipant(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ handle: string; canPost: boolean }>(`/initiatives/${initiativeId}/chat/mute`, {
    body: { handle },
  });
}

export function unmuteParticipant(fetcher: Fetcher, initiativeId: string, handle: string) {
  return fetcher<{ handle: string; canPost: boolean }>(`/initiatives/${initiativeId}/chat/unmute`, {
    body: { handle },
  });
}

// Notes for the main organizer that a lead deleted a post they did not write. Dismissing a note deletes
// it.
export interface PostDeletionMarker {
  id: string;
  deletedByName: string | null;
  deletedBy?: SealedName | null;
  deletedByHandle?: string | null;
  audience: 'all' | 'leads';
  postCreatedAt: string;
}

export async function listPostDeletions(
  fetcher: Fetcher,
  initiativeId: string,
): Promise<{ markers: PostDeletionMarker[]; total: number }> {
  const res = await fetcher<{ deletions: PostDeletionMarker[]; total?: number }>(
    `/initiatives/${initiativeId}/post-deletions`,
    { method: 'GET' },
  );
  return { markers: res.deletions, total: res.total ?? res.deletions.length };
}

export function dismissPostDeletion(fetcher: Fetcher, initiativeId: string, markerId: string) {
  return fetcher<void>(`/initiatives/${initiativeId}/post-deletions/${markerId}/dismiss`, { body: {} });
}

export function dismissAllPostDeletions(fetcher: Fetcher, initiativeId: string) {
  return fetcher<{ cleared: number }>(`/initiatives/${initiativeId}/post-deletions/dismiss-all`, { body: {} });
}
