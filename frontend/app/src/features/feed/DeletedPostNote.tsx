// In the organizer's feed: a note standing where a co-organizer deleted a post, saying who deleted it and
// whether it was in the organizers' room, never what it said. Dismissing it removes the record.
import { useTranslation } from 'react-i18next';
import { ReplyAlertMark } from './ReplyAlertMark';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';
import type { SealedName } from '../../api/types';

// The deleter is named once their sealed name opens and checks, and by their handle until then. Once they
// have left, the note names no one.
export function DeletedPostNote({
  deletedByName: readableName,
  deletedBy = null,
  deletedByHandle = null,
  audience = 'all',
  onDismiss,
}: {
  deletedByName: string | null;
  deletedBy?: SealedName | null;
  deletedByHandle?: string | null;
  audience?: 'all' | 'leads';
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const deletedByName = shownName(deletedBy, readableName, ON_RECORD) ?? deletedBy?.handle ?? deletedByHandle ?? null;
  const inRoom = audience === 'leads';
  return (
    <div className="relative">
      <div className="border-2 border-border border-dashed rounded-sm p-2.5 bg-transparent">
        <p className="font-body text-[13px] text-muted italic pl-6">
          {deletedByName
            ? t(inRoom ? 'feedDeletion.deletedByInRoom' : 'feedDeletion.deletedBy', { name: deletedByName })
            :
              t(inRoom ? 'feedDeletion.deletedByDepartedInRoom' : 'feedDeletion.deletedByDeparted')}
        </p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('feedDeletion.dismiss')}
        title={t('feedDeletion.dismiss')}
        className="note-clip-throb absolute z-20 -top-4 -left-4 h-10 w-10 text-red cursor-pointer"
      >
        <ReplyAlertMark />
      </button>
    </div>
  );
}
