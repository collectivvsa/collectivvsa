// A message's label (such as "A win for the group"), sealed with the group key and padded to one size.
// The app seals one with every message it writes in the feed, empty for none, so the server cannot tell
// which label a message has, or whether it has one.
import type { Post, PostLabel } from '../api/types';
import { authorBinding } from './postBinding';
import { openedPostWords, openedText } from './openedTexts';
import type { TextBinding } from './postText';

export const POST_LABEL_TEXTS = ['', 'management', 'win', 'whyIn'] as const;
export type SealedPostLabel = (typeof POST_LABEL_TEXTS)[number];

// A label is bound to its author and its thread, without the fingerprint of the author's key.
export function postLabelBinding(author: string, parent: string | null): TextBinding {
  return { author, parent, place: '' };
}

export function labelAuthor(post: Pick<Post, 'authorType' | 'authorHandle'>): string {
  return authorBinding(post).split('~')[0]!;
}

// The label a post shows. A sealed message shows only its sealed label, once that opens here. The server's
// plain label fields count only for a plain post, or for re-sealed history whose words open as history.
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
