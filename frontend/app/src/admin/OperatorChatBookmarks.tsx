// Bookmarks on messages in the console's chats: private ones seen only by whoever made them, and shared ones
// anybody in that chat can add, rename or remove. Only a shared one can be marked high priority.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextInput } from '../components/ui';
import { Dialog } from '../components/ui/Dialog';
import { BookmarkClip } from '../features/feed/BookmarkClip';
import { BookmarkRibbon } from '../features/feed/BookmarkRibbon';
import { BookmarkColumn } from '../features/feed/BookmarkColumn';
import type { OperatorBookmark, OperatorBookmarkScope } from '../api/admin';
import { BookmarkBarFrame } from '../features/feed/BookmarkBarFrame';
import { useChatRoom } from './chatRoom';

const SLOT_TOP = 4;
const SLOT_STEP = 50;
const slotStyle = (i: number) => ({ top: `${SLOT_TOP + SLOT_STEP * i}px` });

export function OperatorBookmarkBar({
  bookmarks,
  onJump,
  seeking = null,
  missing = null,
}: {
  bookmarks: OperatorBookmark[];
  onJump?: (messageId: string) => void;
  seeking?: string | null;
  missing?: string | null;
}) {
  const { t } = useTranslation();
  if (bookmarks.length === 0) return null;

  const jump = (messageId: string) =>
    onJump
      ? onJump(messageId)
      : document.getElementById(`opmsg-${messageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  const shared = bookmarks.filter((b) => b.scope === 'shared');
  const personal = bookmarks.filter((b) => b.scope === 'private');

  const ribbon = (b: OperatorBookmark, i: number) => (
    <button
      key={`${b.messageId}-${b.scope}`}
      type="button"
      onClick={() => jump(b.messageId)}
      title={b.name}
      aria-busy={seeking === b.messageId || undefined}
      aria-label={t('bookmarks.jumpLabel', { number: i + 1, name: b.name })}
      data-bookmark-priority={b.highPriority ? b.messageId : undefined}
      className="mark-lift cursor-pointer"
    >
      <BookmarkRibbon
        scope={b.scope === 'shared' ? 'global' : 'private'}
        highPriority={b.highPriority}
        number={i + 1}
        className={`h-14 w-[20.25px] ${b.highPriority ? 'bookmark-attention' : ''}`}
      />
    </button>
  );

  const column = (label: string, items: OperatorBookmark[]) => (
    <BookmarkColumn label={label}>
      {items.length ? items.map(ribbon) : <span className="text-muted text-xs italic pb-2">{t('bookmarks.columnEmpty')}</span>}
    </BookmarkColumn>
  );

  return (
    <BookmarkBarFrame seeking={Boolean(seeking)} missing={Boolean(missing)}>
      {column(t('bookmarks.sharedColumn'), shared)}
      {column(t('bookmarks.privateColumn'), personal)}
    </BookmarkBarFrame>
  );
}

export function OperatorBookmarkableMessage({
  messageId,
  bookmarks,
  onSave,
  onRemove,
  pending = false,
  children,
}: {
  messageId: string;
  bookmarks: OperatorBookmark[];
  onSave: (name: string, scope: OperatorBookmarkScope, highPriority: boolean) => void;
  onRemove: (scope: OperatorBookmarkScope) => void;
  pending?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const words =
    useChatRoom() === 'operators'
      ? {
          scopeShared: t('operatorChat.bookmarks.scopeShared'),
          isSharedNote: t('operatorChat.bookmarks.isSharedNote'),
          highPriorityHint: t('operatorChat.bookmarks.highPriorityHint'),
        }
      : {
          scopeShared: t('professionalConsole.bookmarks.scopeShared'),
          isSharedNote: t('professionalConsole.bookmarks.isSharedNote'),
          highPriorityHint: t('professionalConsole.bookmarks.highPriorityHint'),
        };
  const hasPrivate = bookmarks.some((b) => b.scope === 'private');
  const hasShared = bookmarks.some((b) => b.scope === 'shared');
  const clips = bookmarks;
  const canAdd = !hasPrivate || !hasShared;

  const [mode, setMode] = useState<null | 'add' | 'manage'>(null);
  const [active, setActive] = useState<OperatorBookmark | null>(null);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<OperatorBookmarkScope>('private');
  const [highPriority, setHighPriority] = useState(false);

  function openAdd() {
    setActive(null);
    setName('');
    setScope(hasPrivate && !hasShared ? 'shared' : 'private');
    setHighPriority(false);
    setMode('add');
  }
  function openExisting(b: OperatorBookmark) {
    setActive(b);
    setName(b.name);
    setScope(b.scope);
    setHighPriority(b.highPriority);
    setMode('manage');
  }
  function close() {
    setMode(null);
    setActive(null);
  }
  function submit() {
    const clean = name.trim();
    if (!clean) return;
    onSave(clean, scope, scope === 'shared' ? highPriority : false);
    close();
  }

  const tint = (b: OperatorBookmark) => (b.highPriority ? 'text-red' : b.scope === 'shared' ? 'text-teal' : 'text-gold');

  return (
    <div id={`opmsg-${messageId}`} className="group relative flex flex-col">
      {canAdd && (
        <button
          type="button"
          onClick={openAdd}
          aria-label={t('bookmarks.addLabel')}
          title={t('bookmarks.addLabel')}
          className="group/clip absolute inset-y-0 left-[calc(var(--note-clip-left)_+_9px)] w-8 cursor-pointer"
        >
          <span
            aria-hidden
            style={slotStyle(clips.length)}
            className="pointer-events-none absolute left-[-9px] h-[52px] w-[52px] text-muted opacity-0 transition-opacity group-hover/clip:opacity-60 group-focus-visible/clip:opacity-90"
          >
            <BookmarkClip className="h-full w-full" />
          </span>
        </button>
      )}

      {clips.map((b, i) => (
        <button
          key={`${b.messageId}-${b.scope}`}
          type="button"
          onClick={() => openExisting(b)}
          aria-label={t('bookmarks.clipLabel', { name: b.name })}
          title={t('bookmarks.clipLabel', { name: b.name })}
          style={slotStyle(i)}
          className={`absolute left-[var(--note-clip-left)] h-[52px] w-[52px] cursor-pointer ${tint(b)} ${b.highPriority ? 'note-clip-throb' : ''}`}
        >
          <BookmarkClip className="h-full w-full" />
        </button>
      ))}

      {children}

      <Dialog open={mode !== null} onClose={close}>
        <div className="bg-surface border-2 border-border rounded-md shadow-lg p-5 w-[min(20rem,90vw)] flex flex-col gap-3">
          <h3 className="font-display text-lg">{mode === 'add' ? t('bookmarks.addTitle') : t('bookmarks.editTitle')}</h3>
          <TextInput
            id={`opbookmark-name-${messageId}`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('bookmarks.namePlaceholder')}
            maxLength={80}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
          />
          {mode === 'add' && !hasPrivate && !hasShared && (
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="text-muted text-xs mb-1">{t('bookmarks.scopeLegend')}</legend>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="radio" name={`opbm-scope-${messageId}`} checked={scope === 'private'} onChange={() => setScope('private')} />
                {t('bookmarks.scopePrivate')}
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="radio" name={`opbm-scope-${messageId}`} checked={scope === 'shared'} onChange={() => setScope('shared')} />
                {words.scopeShared}
              </label>
            </fieldset>
          )}
          {mode === 'manage' && active && (
            <p className="text-muted text-xs">{active.scope === 'shared' ? words.isSharedNote : t('bookmarks.isPrivateNote')}</p>
          )}
          {scope === 'shared' && (
            <label className="flex items-start gap-2 cursor-pointer text-sm">
              <input type="checkbox" className="mt-0.5" checked={highPriority} onChange={(e) => setHighPriority(e.target.checked)} />
              <span>
                {t('bookmarks.highPriority')}
                <span className="block text-muted text-xs">{words.highPriorityHint}</span>
              </span>
            </label>
          )}
          <div className="flex gap-2 justify-between">
            {mode === 'manage' && active ? (
              <Button
                variant="ghost"
                onClick={() => {
                  onRemove(active.scope);
                  close();
                }}
                disabled={pending}
              >
                {t('bookmarks.remove')}
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="ghost" onClick={close}>
                {t('bookmarks.cancel')}
              </Button>
              <Button onClick={submit} disabled={pending || !name.trim()}>
                {t('bookmarks.save')}
              </Button>
            </div>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
