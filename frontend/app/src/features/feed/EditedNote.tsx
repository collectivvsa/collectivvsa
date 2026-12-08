// The line under an edited strike or meeting record: when it was edited and, when the server names an
// editor, who, shown once that person's sealed name opens and checks.
import { useTranslation } from 'react-i18next';
import type { Post } from '../../api/types';
import { formatDateTime } from '../../i18n/dates';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';

export function EditedNote({ post }: { post: Post }) {
  const { t } = useTranslation();
  useOpenedNames();
  if (!post.editedAt) return null;
  const when = formatDateTime(post.editedAt);
  const editor = shownName(post.editedBy, post.editedByName ?? null, ON_RECORD);
  return (
    <p className="text-muted text-[11px] mt-1.5">
      {editor
        ? t('feedEdit.editedByMeta', { name: editor, when })
        : t('feedEdit.editedMeta', { when })}
    </p>
  );
}
