// Decides whether a post is the reader's own, answers one of theirs, or mentions them, always by the
// member's public handle, never by a name.
import type { Post } from '../../api/types';

export function isMine(post: Pick<Post, 'authorType' | 'authorHandle'>, myHandle: string | null | undefined): boolean {
  return post.authorType === 'participant' && myHandle != null && post.authorHandle === myHandle;
}

export function answersMe(post: Pick<Post, 'replyTo'>, myHandle: string | null | undefined): boolean {
  return post.replyTo?.authorType === 'participant' && myHandle != null && post.replyTo.authorHandle === myHandle;
}

export function namesMe(post: Pick<Post, 'mentionHandles'>, myHandle: string | null | undefined): boolean {
  return myHandle != null && (post.mentionHandles ?? []).includes(myHandle);
}
