// One message in a member's conversation with the organizing team, under its author's name, avatar and
// role. The member and the team are named to each other here. Edit and Delete appear only on one's own
// messages.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '../../i18n/dates';
import { MessageRow } from '../feed/MessageRow';
import { DELETE_MARK, EDIT_MARK, PostActionButton } from '../feed/PostActionButton';
import { Linkify } from '../../components/Linkify';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';
import type { TeamMessage } from '../../api/noShortcuts';
import { MeetingCard } from './MeetingCard';
import { TEAM_MESSAGE_MAX } from './teamSealing';
import { shownName, useOpenedNames } from '../../crypto/openedNames';
import { NotSealedLine } from '../e2ee/PostSealNote';
import { KeyChangeNotice } from '../e2ee/AuthorKeyNotice';

export function TeamMessageRow({
  message,
  onEdit,
  onDelete,
  busy,
  side = 'member',
  memberName,
  onAnswer,
  onMarkHeld,
  meetingHeldExtra,
  initiativeId,
}: {
  message: TeamMessage;
  onEdit?: (body: string) => Promise<unknown>;
  onDelete?: () => void;
  busy?: boolean;
  side?: 'member' | 'lead';
  memberName?: string;
  onAnswer?: (answer: 'yes' | 'no') => void;
  onMarkHeld?: (held: boolean) => void;
  meetingHeldExtra?: ReactNode;
  initiativeId: string;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.body);
  const { ref: draftRef, insert: insertEmoji } = useCursorInsert(draft, setDraft);
  const historySealed = (message as { historySealed?: true }).historySealed === true;
  const notSealed = !historySealed && (message as { notSealed?: true }).notSealed === true;
  const openedKey = (message as { openedKey?: string }).openedKey;
  const keyNotice = message.authorHandle
    ? <KeyChangeNotice initiativeId={initiativeId} handle={message.authorHandle} authorKey={openedKey && !historySealed ? openedKey : undefined} name={message.authorSealedName} mine={message.mine} />
    : null;

  const authorName = shownName(message.authorSealedName, message.authorName, message.authorHandle) ?? message.authorHandle;
  const author =
    message.authorRole === 'organizer'
      ? t('feed.organizerAuthorNamed', { username: authorName })
      : message.authorRole === 'coOrganizer'
        ? t('feed.coOrganizerAuthorNamed', { username: authorName })
        : `@${authorName}`;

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
      <button type="button" onClick={onDelete} disabled={busy} className="bg-transparent border-none text-red text-xs cursor-pointer px-0 disabled:opacity-50">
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
        <PostActionButton {...DELETE_MARK} action="delete" label={t('feedEdit.deleteCta')} tooltip={t('feedEdit.deleteTooltip')} onClick={() => setConfirming(true)} />
      )}
    </span>
  );

  return (
    <MessageRow
      kind={message.meeting ? 'meeting' : 'message'}
      author={author}
      avatar={message.authorAvatar}
      emblem={message.authorEmblem}
      authorHandle={message.authorHandle}
      timestamp={message.createdAt}
      postId={message.id}
      own={message.mine}
      actions={actions}
    >
      {message.meeting ? (
        <>
          <MeetingCard
            meeting={message.meeting}
            note={message.body}
            side={side}
            memberName={memberName}
            onAnswer={onAnswer}
            onMarkHeld={onMarkHeld}
            busy={busy}
            heldExtra={meetingHeldExtra}
          />
          {historySealed && <p className="text-muted text-[11px] mt-1.5" data-testid="team-history-sealed">{t('feed.historySealed')}</p>}
          {notSealed && <NotSealedLine testId="team-not-sealed" className="text-muted text-[11px] mt-1.5" />}
          {keyNotice}
        </>
      ) : message.trustShare ? (
        <p className="text-[14px] font-semibold" data-testid="trust-share">
          {side === 'member'
            ? t('teamThread.trustShareOwn', { count: message.trustShare.count })
            : t('teamThread.trustShareTeam', { username: memberName ?? authorName, count: message.trustShare.count })}
        </p>
      ) : editing ? (
        <div>
          <textarea
            ref={draftRef}
            aria-label={t('feedEdit.editLabel')}
            maxLength={TEAM_MESSAGE_MAX}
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
          {historySealed && <p className="text-muted text-[11px] mt-1.5" data-testid="team-history-sealed">{t('feed.historySealed')}</p>}
          {notSealed && <NotSealedLine testId="team-not-sealed" className="text-muted text-[11px] mt-1.5" />}
          {message.editedAt && (
            <p className="text-muted text-[11px] mt-1.5">{t('feedEdit.editedMeta', { when: formatDateTime(message.editedAt) })}</p>
          )}
          {keyNotice}
        </>
      )}
    </MessageRow>
  );
}
