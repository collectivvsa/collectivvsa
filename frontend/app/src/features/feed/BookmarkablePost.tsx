// Wraps a post so it can be bookmarked from the margin: a clip for each bookmark the reader can see, and
// the box to add, rename or remove one. Only the organizers can make the shared bookmark.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, TextInput } from '../../components/ui';
import { Dialog } from '../../components/ui/Dialog';
import { BookmarkClip } from './BookmarkClip';
import type { Bookmark, BookmarkScope } from '../../api/bookmarks';
import { useFeedChannel } from './feedChannel';
import { BookmarkNameSealNote } from '../e2ee/PostSealNote';

type SealedNamed = Bookmark & { nameHistory?: true; nameNotSealed?: true };

const SLOT_TOP = 4;
const SLOT_STEP = 50;
const slotStyle = (i: number) => ({ top: `${SLOT_TOP + SLOT_STEP * i}px` });

export function BookmarkablePost({
  postId,
  viewerRole,
  canShare,
  bookmarks,
  onSave,
  onRemove,
  pending = false,
  children,
}: {
  postId: string;
  viewerRole: 'organizer' | 'participant';
  canShare?: boolean;
  bookmarks: Bookmark[];
  onSave: (name: string, scope: BookmarkScope, highPriority: boolean) => void;
  onRemove: (scope: BookmarkScope) => void;
  pending?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const channel = useFeedChannel();
  const isOrganizer = canShare ?? viewerRole === 'organizer';

  const mineList = bookmarks.filter((b) => b.mine);
  const others = bookmarks.filter((b) => !b.mine);
  const clips = [...mineList, ...others];
  const hasPrivate = mineList.some((b) => b.scope === 'private');
  const hasGlobal = mineList.some((b) => b.scope === 'global');
  const canAdd = isOrganizer ? !hasPrivate || !hasGlobal : !hasPrivate;

  const [mode, setMode] = useState<null | 'add' | 'manage' | 'view'>(null);
  const [active, setActive] = useState<Bookmark | null>(null);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<BookmarkScope>('private');
  const [highPriority, setHighPriority] = useState(false);

  function openAdd() {
    setActive(null);
    setName('');
    setScope(isOrganizer && hasPrivate && !hasGlobal ? 'global' : 'private');
    setHighPriority(false);
    setMode('add');
  }
  // A sealed name that did not open is left out of the box, so saving cannot store its placeholder. A
  // member's bookmark is always sent as private, and only a shared one may be the high-priority pin.
  function openExisting(b: Bookmark) {
    setActive(b);
    if (b.mine) {
      setName((b as Bookmark & { nameOpened?: boolean }).nameOpened === false ? '' : b.name);
      setScope(b.scope);
      setHighPriority(b.highPriority);
      setMode('manage');
    } else {
      setMode('view');
    }
  }
  function close() {
    setMode(null);
    setActive(null);
  }
  function submit() {
    const clean = name.trim();
    if (!clean) return;
    const effScope = isOrganizer ? scope : 'private';
    onSave(clean, effScope, effScope === 'global' ? highPriority : false);
    close();
  }

  const tint = (b: Bookmark) => (b.highPriority ? 'text-red' : b.scope === 'global' ? 'text-teal' : 'text-gold');

  return (
    <div id={`post-${postId}`} className="group relative flex flex-col">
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
          key={`${b.postId}-${b.scope}`}
          type="button"
          onClick={() => openExisting(b)}
          aria-label={t('bookmarks.clipLabel', { name: b.name })}
          title={t('bookmarks.clipLabel', { name: b.name })}
          style={slotStyle(i)}
          className={`mark-lift-static absolute left-[var(--note-clip-left)] h-[52px] w-[52px] cursor-pointer ${tint(b)} ${b.highPriority ? 'note-clip-throb' : ''}`}
        >
          <BookmarkClip className="h-full w-full" />
        </button>
      ))}

      {children}

      <Dialog open={mode !== null} onClose={close}>
        <div className="bg-surface border-2 border-border rounded-md shadow-lg p-5 w-[min(20rem,90vw)] flex flex-col gap-3">
          <h3 className="font-display text-lg">{mode === 'add' ? t('bookmarks.addTitle') : t('bookmarks.editTitle')}</h3>

          {mode === 'view' ? (
            <>
              <p className="text-sm">{active?.name}</p>
              {active && <BookmarkNameSealNote bookmark={active as SealedNamed} />}
              <p className="text-muted text-xs">{t('bookmarks.sharedByOrganizer')}</p>
              <div className="flex justify-end">
                <Button variant="ghost" onClick={close}>
                  {t('bookmarks.close')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <TextInput
                id={`bookmark-name-${postId}`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('bookmarks.namePlaceholder')}
                maxLength={80}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit();
                }}
              />
              {mode === 'manage' && active && <BookmarkNameSealNote bookmark={active as SealedNamed} />}
              {isOrganizer && mode === 'add' && !hasPrivate && !hasGlobal && (
                <fieldset className="flex flex-col gap-1 text-sm">
                  <legend className="text-muted text-xs mb-1">{t('bookmarks.scopeLegend')}</legend>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name={`bm-scope-${postId}`} checked={scope === 'private'} onChange={() => setScope('private')} />
                    {t('bookmarks.scopePrivate')}
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="radio" name={`bm-scope-${postId}`} checked={scope === 'global'} onChange={() => setScope('global')} />
                    {channel === 'room' ? t('organizerRoom.scopeRoom') : channel === 'verified' ? t('verifiedChat.scope') : t('bookmarks.scopeGlobal')}
                  </label>
                </fieldset>
              )}
              {isOrganizer && mode === 'manage' && active && (
                <p className="text-muted text-xs">
                  {active.scope === 'global'
                    ? channel === 'room' ? t('organizerRoom.isSharedNote') : channel === 'verified' ? t('verifiedChat.isSharedNote') : t('bookmarks.isSharedNote')
                    : t('bookmarks.isPrivateNote')}
                </p>
              )}
              {isOrganizer && scope === 'global' && (
                <label className="flex items-start gap-2 cursor-pointer text-sm">
                  <input type="checkbox" className="mt-0.5" checked={highPriority} onChange={(e) => setHighPriority(e.target.checked)} />
                  <span>
                    {t('bookmarks.highPriority')}
                    <span className="block text-muted text-xs">{t('bookmarks.highPriorityHint')}</span>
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
            </>
          )}
        </div>
      </Dialog>
    </div>
  );
}
