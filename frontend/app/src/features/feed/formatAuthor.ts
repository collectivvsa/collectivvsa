// The name shown beside a post: a member's sealed name once it opens and checks under the post's author,
// and otherwise their public handle, with a co-organizer's role marked.
import type { TFunction } from 'i18next';
import type { Post } from '../../api/types';
import { shownName } from '../../crypto/openedNames';

// The organizer's posts name no member, so the name beside them is the one the server sends, shown once it
// opens and checks. Without one, the post reads "Organizer".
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
