// The lines under a post about its sealing: re-sealed history says so, a plain post where none should be
// says it was not sealed on the writer's device, and otherwise the author's key check.
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { Post } from '../../api/types';
import { heldSession, subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { plainFieldWhereNoneShould, plainWhereNoneShould } from './plainWhereNoneShould';
import { AuthorKeyNotice, SECTION } from './AuthorKeyNotice';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { announcementIsOurs, documentRefTitle, recogniseAnnouncement } from '../feed/automatedAnnouncement';

export { plainFieldWhereNoneShould, plainWhereNoneShould };

let version = 0;
subscribeGroupKeys(() => {
  version += 1;
});
export const useGroupKeys = () => useSyncExternalStore(subscribeGroupKeys, () => version);

// An announcement counts as the app's own only when its words match an announcement the app knows, since
// the server's flag alone could be set on any plain words. A post is dated by its last edit.
export function unsealedWhereNoneShould(
  initiativeId: string,
  post: Pick<Post, 'textSealed' | 'automated' | 'createdAt' | 'authorType' | 'content'> & { editedAt?: string | null; documentRef?: Post['documentRef'] },
): boolean {
  const match = post.automated === true && post.authorType === 'organizer' ? recogniseAnnouncement(post.content ?? '') : null;
  const ours = match !== null && announcementIsOurs(match, post);
  return plainWhereNoneShould(initiativeId, { sealed: post.textSealed === true, ours, writtenAt: post.editedAt ?? post.createdAt });
}

// The same lines for documents, suggestions, document titles in announcements, quoted posts and bookmark
// names.
export function DocumentSealNote({ initiativeId, doc }: { initiativeId: string; doc: { textSealed?: true; historySealed?: true; updatedAt: string } }) {
  const { t } = useTranslation();
  useGroupKeys();
  if (doc.historySealed) {
    return (
      <p className="text-muted text-[12px]" data-testid="document-history-sealed">
        {t('feed.historySealed')}
      </p>
    );
  }
  if (plainWhereNoneShould(initiativeId, { sealed: doc.textSealed === true, writtenAt: doc.updatedAt })) {
    return <NotSealedLine testId="document-not-sealed" className="text-muted text-[12px]" />;
  }
  return null;
}

export function SuggestionSealNote({ initiativeId, suggestion }: { initiativeId: string; suggestion: { textSealed?: true; createdAt: string } }) {
  useGroupKeys();
  if (!plainWhereNoneShould(initiativeId, { sealed: suggestion.textSealed === true, writtenAt: suggestion.createdAt })) return null;
  return <NotSealedLine testId="suggestion-not-sealed" className="text-[11px] text-muted" />;
}

export function DocumentTitleSealNote({ documentRef, audience, writtenAt }: { documentRef: { title: string; titleSealed?: true }; audience: Post['audience'] | undefined; writtenAt: string }) {
  const { t } = useTranslation();
  useGroupKeys();
  useOpenedTexts();
  if (documentRef.titleSealed) {
    const opened = documentRefTitle(documentRef, audience);
    if (opened.state !== 'open' || !opened.history) return null;
    return (
      <p className={`${SECTION} text-muted`} data-testid="announcement-history-sealed">
        {t('feed.historySealed')}
      </p>
    );
  }
  if (!plainFieldWhereNoneShould(documentRef.title, false, writtenAt)) return null;
  return <NotSealedLine testId="announcement-not-sealed" className={`${SECTION} text-muted`} />;
}

export function QuoteSealNote({ post }: { post: Post }) {
  const { t } = useTranslation();
  useGroupKeys();
  if (post.textSealed === true && post.historySealed === true) {
    return (
      <p className="text-muted text-[11px] mt-0.5" data-testid="quote-history-sealed">
        {t('feed.historySealed')}
      </p>
    );
  }
  const session = heldSession();
  if (session && unsealedWhereNoneShould(session.initiativeId, post)) return <NotSealedLine testId="quote-not-sealed" className="text-muted text-[11px] mt-0.5" />;
  return null;
}

export function BookmarkNameSealNote({ bookmark }: { bookmark: { nameHistory?: true; nameNotSealed?: true } }) {
  const { t } = useTranslation();
  if (bookmark.nameHistory) {
    return (
      <p className="text-muted text-xs" data-testid="bookmark-history-sealed">
        {t('feed.historySealed')}
      </p>
    );
  }
  if (bookmark.nameNotSealed) return <NotSealedLine testId="bookmark-not-sealed" className="text-muted text-xs" />;
  return null;
}

export function NotSealedLine({ testId, className = 'text-muted text-[12px] mt-1' }: { testId: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={className} data-testid={testId}>
      {t('feed.notSealed')}
    </p>
  );
}

export function PostSealNote({ initiativeId, post, mine = false }: { initiativeId: string; post: Post; mine?: boolean }) {
  const { t } = useTranslation();
  useGroupKeys();
  const keyNotice = <AuthorKeyNotice initiativeId={initiativeId} post={post} mine={mine} />;
  if (post.textSealed === true && post.historySealed === true) {
    return (
      <>
        <p className={`${SECTION} text-muted`} data-testid="post-history-sealed">
          {t('feed.historySealed')}
        </p>
        {keyNotice}
      </>
    );
  }
  if (unsealedWhereNoneShould(initiativeId, post)) {
    return (
      <>
        <p className={`${SECTION} text-muted`} data-testid="post-not-sealed">
          {t('feed.notSealed')}
        </p>
        {keyNotice}
      </>
    );
  }
  return keyNotice;
}
