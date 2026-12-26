// One message in a support conversation, in the member's app and in the operator console. A member always
// shows as a hidden user, an operator as the team, and a labor organizer as that, each with a chosen
// display name if set.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '../../i18n/dates';
import { MessageRow } from '../feed/MessageRow';
import { DELETE_MARK, EDIT_MARK, PostActionButton } from '../feed/PostActionButton';
import { Linkify } from '../../components/Linkify';
import { DEFAULT_AVATAR, HIDDEN_USER_AVATAR } from '../../components/avatars';
import { operatorEmblem, professionalEmblem } from '../../components/emblems';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';
import type { SupportMessage } from '../../api/types';
import type { SupportWith } from '../../api/support';

export function SupportMessageRow({
  message,
  who = 'team',
  own = false,
  onEdit,
  onDelete,
  busy,
}: {
  message: SupportMessage;
  who?: SupportWith;
  own?: boolean;
  onEdit?: (body: string) => Promise<unknown>;
  onDelete?: () => void;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body);
  const { ref: draftRef, insert: insertEmoji } = useCursorInsert(draft, setDraft);

  const isAdmin = message.senderRole === 'admin';
  const professional = who === 'professional';
  const author = isAdmin && professional
    ? message.adminDisplayName
      ? t('professional.senderNamed', { name: message.adminDisplayName })
      : t('professional.senderPlain')
    : isAdmin
    ? message.adminDisplayName
      ? t('support.senderTeam', { name: message.adminDisplayName })
      : t('support.senderTeamPlain')
    : t('support.senderHidden');

  const canManage = Boolean(onEdit || onDelete);
  const linkClass = 'bg-transparent border-none text-muted text-xs cursor-pointer hover:text-text px-0 disabled:opacity-50';

  async function saveEdit() {
    const trimmed = draft.trim();
    if (!trimmed || !onEdit) return;
    try {
      await onEdit(trimmed);
      setEditing(false);
    } catch {
    }
  }

  const actions = !canManage || editing ? undefined : confirming ? (
    <span className="flex items-center gap-2 text-xs">
      <span className="text-muted">{t('feedEdit.deleteConfirmPrompt')}</span>
      <button
        type="button"
        onClick={onDelete}
        disabled={busy}
        className="bg-transparent border-none text-red text-xs cursor-pointer px-0 disabled:opacity-50"
      >
        {t('feedEdit.confirmCta')}
      </button>
      <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={linkClass}>
        {t('feedEdit.cancelCta')}
      </button>
    </span>
  ) : (
    <span className="contents">
      {onEdit && (
        <PostActionButton
          {...EDIT_MARK}
          action="edit"
          label={t('feedEdit.editCta')}
          tooltip={t('feedEdit.editTooltip')}
          onClick={() => {
            setDraft(message.body);
            setEditing(true);
          }}
        />
      )}
      {onDelete && (
        <PostActionButton
          {...DELETE_MARK}
          action="delete"
          label={t('feedEdit.deleteCta')}
          tooltip={t('feedEdit.deleteTooltip')}
          onClick={() => setConfirming(true)}
        />
      )}
    </span>
  );

  return (
    <MessageRow
      kind="message"
      author={author}
      avatar={isAdmin ? message.adminAvatar ?? DEFAULT_AVATAR : HIDDEN_USER_AVATAR}
      emblem={isAdmin ? (professional ? professionalEmblem : operatorEmblem)(message.adminEmblemColor) : undefined}
      timestamp={message.createdAt}
      postId={message.id}
      own={own}
      actions={actions}
    >
      {editing ? (
        <div>
          <textarea
            ref={draftRef}
            aria-label={t('feedEdit.editLabel')}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            className="font-body bg-bg border border-border text-text w-full px-3 py-2 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
          />
          <div className="flex items-center gap-3 mt-2 text-xs">
            <EmojiPickerButton onSelect={insertEmoji} disabled={busy} />
            <button
              type="button"
              onClick={() => void saveEdit()}
              disabled={busy || !draft.trim()}
              className="bg-transparent border-none text-teal cursor-pointer px-0 disabled:opacity-50"
            >
              {t('feedEdit.editSaveCta')}
            </button>
            <button type="button" onClick={() => setEditing(false)} disabled={busy} className={linkClass}>
              {t('feedEdit.editCancelCta')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <Linkify text={message.body} />
          {message.editedAt && (
            <p className="text-muted text-[11px] mt-1.5">
              {t('feedEdit.editedMeta', { when: formatDateTime(message.editedAt) })}
            </p>
          )}
        </>
      )}
    </MessageRow>
  );
}
