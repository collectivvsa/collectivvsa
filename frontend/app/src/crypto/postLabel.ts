import type { Post, PostLabel } from '../api/types';
import { authorBinding } from './postBinding';
import { openedPostWords, openedText } from './openedTexts';
import type { TextBinding } from './postText';

export const POST_LABEL_TEXTS = ['', 'management', 'win', 'whyIn'] as const;
export type SealedPostLabel = (typeof POST_LABEL_TEXTS)[number];

export function postLabelBinding(author: string, parent: string | null): TextBinding {
  return { author, parent, place: '' };
}

export function labelAuthor(post: Pick<Post, 'authorType' | 'authorHandle'>): string {
  return authorBinding(post).split('~')[0]!;
}

export function postLabelOf(post: Post): 'management' | PostLabel | null {
  if (post.labelSealed) {
    const opened = openedText(post.labelSealed, 'post-label', postLabelBinding(labelAuthor(post), post.replyTo?.id ?? null));
    if (opened.state !== 'open') return null;
    return opened.text === 'management' || opened.text === 'win' || opened.text === 'whyIn' ? opened.text : null;
  }
  if (post.textSealed && (!post.historySealed || openedPostWords(post).state !== 'open')) return null;
  if (post.managementResponse) return 'management';
  return post.postLabel ?? null;
}
