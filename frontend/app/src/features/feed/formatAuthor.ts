import type { TFunction } from 'i18next';
import type { Post } from '../../api/types';
import { shownName } from '../../crypto/openedNames';

export function formatPostAuthor(
  post: Pick<Post, 'authorType' | 'authorUsername' | 'authorName'> & { authorHandle?: string | null; authorIsCoOrganizer?: boolean },
  t: TFunction,
): string {
  const name = shownName(post.authorName, post.authorUsername, post.authorType === 'participant' ? (post.authorHandle ?? '') : null);
  if (post.authorType === 'participant') {
    const shown = name ?? post.authorHandle ?? '';
    return post.authorIsCoOrganizer
      ? t('feed.coOrganizerAuthorNamed', { username: shown })
      : `@${shown}`;
  }
  return name
    ? t('feed.organizerAuthorNamed', { username: name })
    : t('feed.organizerAuthor');
}
