// The "View document" button on the feed post announcing a shared document. A sealed title is shown once
// it opens with the key of the announcement's channel, and while it is locked the button names no title.
import { useTranslation } from 'react-i18next';
import type { Post } from '../../api/types';
import { Mark } from '../../components/marks';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { documentRefTitle } from '../feed/automatedAnnouncement';

export function DocumentLinkButton({
  documentRef,
  audience,
  onOpen,
}: {
  documentRef: { id: string; title: string; titleSealed?: true };
  audience?: Post['audience'];
  onOpen?: (documentId: string) => void;
}) {
  const { t } = useTranslation();
  useOpenedTexts();
  if (!onOpen) return null;
  const opened = documentRefTitle(documentRef, audience);
  if (opened.state === 'pending') return null;
  const label = opened.state === 'open'
    ? t('documents.viewLink', { title: opened.text })
    : opened.state === 'locked' ? t('documents.viewLinkLocked') : t('documents.viewLink', { title: t('feed.sealedUnreadable') });
  return (
    <button
      type="button"
      onClick={() => onOpen(documentRef.id)}
      className="mt-2 flex w-fit items-center gap-1.5 rounded-md border border-teal/50 bg-teal/10 text-teal px-2.5 py-1 text-[13px] font-semibold hover:bg-teal/20 cursor-pointer"
    >
      <Mark name="file" className="h-5 w-auto shrink-0" />
      {label}
    </button>
  );
}
