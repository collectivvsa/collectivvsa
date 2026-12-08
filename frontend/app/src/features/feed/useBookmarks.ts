// The reader's bookmarks in one channel: their own private ones and the group's shared ones. Adding or
// renaming one sends its name sealed.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/AuthContext';
import { openedFieldText, useOpenedTexts } from '../../crypto/openedTexts';
import { OWN_SEALED_BOOKMARK_NAME, openedOwnBookmarkName, useOwnBookmarkNames } from '../../crypto/ownBookmarkNames';
import type { TextChannel } from '../../crypto/postText';
import { bookmarkNameText } from './sealedComposer';
import { listRoomBookmarks, listVerifiedBookmarks, listBookmarks, setBookmark, removeBookmark, type Bookmark, type BookmarkScope } from '../../api/bookmarks';
import { useFeedChannel } from './feedChannel';
import { plainWhereNoneShould } from '../e2ee/plainWhereNoneShould';
import { withoutOurFlags } from '../e2ee/ourFlags';
import { useGroupKeys } from '../e2ee/PostSealNote';

export function useBookmarks(initiativeId: string) {
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const channel = useFeedChannel();
  const queryKey = ['bookmarks', channel, initiativeId];
  const { t } = useTranslation();
  useOpenedTexts();
  useOwnBookmarkNames();
  useGroupKeys();
  const textChannel: TextChannel = channel === 'room' ? 'leads' : channel === 'verified' ? 'verified' : 'all';

  const query = useQuery({
    queryKey,
    queryFn: () =>
      (channel === 'room'
        ? listRoomBookmarks(authFetch, initiativeId)
        : channel === 'verified'
          ? listVerifiedBookmarks(authFetch, initiativeId)
          : listBookmarks(authFetch, initiativeId)
      ).then((r) => r.bookmarks),
  });
  const invalidate = () => queryClient.invalidateQueries({ queryKey });

  const raw = query.data ?? [];
  const save = useMutation({
    mutationFn: async (v: { postId: string; name: string; scope: BookmarkScope; highPriority?: boolean }) => {
      return setBookmark(
        authFetch,
        v.postId,
        await bookmarkNameText(initiativeId, v.name, { postId: v.postId, channel: textChannel, scope: v.scope }),
        v.scope,
        v.highPriority ?? false,
      );
    },
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: (v: { postId: string; scope: BookmarkScope }) => removeBookmark(authFetch, v.postId, v.scope),
    onSuccess: invalidate,
  });

  // A private name opens only in the form sealed to its maker's own key, and a shared one with the
  // channel's key, bound to its post. Marks only this app may set are taken off what the server sends.
  const bookmarks = raw.map((wire): Bookmark & { nameOpened?: boolean; nameHistory?: true; nameNotSealed?: true } => {
    const b = withoutOurFlags(wire, ['nameOpened', 'nameHistory', 'nameNotSealed']);
    if (!b.nameSealed) return plainWhereNoneShould(initiativeId, { sealed: false, ...(b.createdAt ? { writtenAt: b.createdAt } : {}) }) ? { ...b, nameNotSealed: true } : b;
    const opened = b.scope === 'private'
      ? OWN_SEALED_BOOKMARK_NAME.test(b.name) ? openedOwnBookmarkName(b.name, initiativeId, b.postId, textChannel) : { state: 'unreadable' as const }
      : openedFieldText(b.name, 'bookmark-name', textChannel, { author: '', parent: '', place: b.postId });
    if (opened.state === 'open') return { ...b, name: opened.text, nameOpened: true, ...('history' in opened && opened.history ? { nameHistory: true as const } : {}) };
    return { ...b, name: opened.state === 'pending' ? '' : opened.state === 'locked' ? t('inviteWords.lockedMessage') : t('feed.sealedUnreadable'), nameOpened: false };
  });
  const forPostAll = (postId: string): Array<Bookmark & { nameOpened?: boolean }> => bookmarks.filter((b) => b.postId === postId);

  return { bookmarks, forPostAll, save, remove };
}
