// Opens a sealed poll's question and options for the screen, under the poll's author. Votes go by
// position, so what is opened here is only shown, never sent.
import type { TFunction } from 'i18next';
import type { Post } from '../../api/types';
import { openedText, type Opened } from '../../crypto/openedTexts';
import { postBinding } from '../../crypto/postBinding';

export function shown(opened: Opened, t: TFunction): string {
  switch (opened.state) {
    case 'open':
      return opened.text;
    case 'pending':
      return '';
    case 'locked':
      return t('inviteWords.lockedMessage');
    case 'unreadable':
      return t('feed.sealedUnreadable');
  }
}

// The question opens first and names the poll's own random identifier. Each option opens only if it names
// the same one, in its own position, so options cannot be swapped or moved in from another poll.
export function pollShown<P extends Pick<Post, 'question' | 'options' | 'authorType' | 'authorHandle' | 'replyTo' | 'frankingTag'> & { textSealed?: true; audience?: Post['audience']; historySealed?: true; optionTags?: string[] }>(
  post: P,
  t: TFunction,
): P {
  if (!post.textSealed) return post;
  const channel = post.audience ?? 'all';
  const asked = post.question === null || post.question === undefined
    ? null
    : openedText(post.question, 'poll-question', postBinding(post), post.frankingTag ?? '', channel);
  const optionState = (option: string, i: number): Opened => {
    if (!asked || asked.state !== 'open') return asked ?? { state: 'unreadable' };
    if (!asked.parent) return { state: 'unreadable' };
    const tag = post.historySealed ? (post.optionTags?.[i] ?? '') : undefined;
    return openedText(option, 'poll-option', { ...postBinding(post, String(i)), parent: asked.parent }, tag, channel);
  };
  const options = post.options ? post.options.map((option, i) => shown(optionState(option, i), t)) : post.options;
  return { ...post, question: asked === null ? post.question : shown(asked, t), options };
}
