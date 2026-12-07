import { useTranslation } from 'react-i18next';
import { ReplyAlertMark } from './ReplyAlertMark';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';
import type { SealedName } from '../../api/types';

export function DeletedPostNote({
  deletedByName: readableName,
  deletedBy = null,
  audience = 'all',
  onDismiss,
}: {
  deletedByName: string | null;
  deletedBy?: SealedName | null;
  audience?: 'all' | 'leads';
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const deletedByName = shownName(deletedBy, readableName, ON_RECORD);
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
