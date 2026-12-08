// The bookmark bar above a chat: the group's shared bookmarks on one side and the reader's private ones on
// the other. Pressing one takes the reader to its post.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookmarkRibbon } from './BookmarkRibbon';
import { BookmarkColumn } from './BookmarkColumn';
import type { Bookmark } from '../../api/bookmarks';
import { BookmarkBarFrame } from './BookmarkBarFrame';

export function BookmarkBar({
  bookmarks,
  onJump,
  seeking = null,
  missing = null,
}: {
  bookmarks: Bookmark[];
  onJump?: (target: { id: string; createdAt: string }) => void;
  seeking?: string | null;
  missing?: string | null;
}) {
  const { t } = useTranslation();
  const pressingRef = useRef(false);
  const touchHandledRef = useRef(false);
  const [pressedKey, setPressedKey] = useState<string | null>(null);
  if (bookmarks.length === 0) return null;

  const jump = (b: Bookmark) =>
    onJump && b.postCreatedAt
      ? onJump({ id: b.postId, createdAt: b.postCreatedAt })
      : document.getElementById(`post-${b.postId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });

  const shared = bookmarks.filter((b) => b.scope === 'global');
  const personal = bookmarks.filter((b) => b.scope === 'private');

  const keyOf = (b: Bookmark) => `${b.postId}-${b.scope}`;
  const byKey = new Map(bookmarks.map((b) => [keyOf(b), b]));
  const pressed = pressedKey ? byKey.get(pressedKey) : undefined;

  const ribbonKeyAt = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y);
    return el?.closest('[data-bookmark-key]')?.getAttribute('data-bookmark-key') ?? null;
  };

  const ribbon = (b: Bookmark, i: number) => (
    <button
      key={keyOf(b)}
      type="button"
      data-bookmark-key={keyOf(b)}
      onClick={() => {
        if (touchHandledRef.current) {
          touchHandledRef.current = false;
          return;
        }
        jump(b);
      }}
      onPointerDown={(e) => {
        if (e.pointerType !== 'touch') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        pressingRef.current = true;
        setPressedKey(keyOf(b));
      }}
      onPointerMove={(e) => {
        if (!pressingRef.current || e.pointerType !== 'touch') return;
        const over = ribbonKeyAt(e.clientX, e.clientY);
        if (over) setPressedKey(over);
      }}
      onPointerUp={(e) => {
        if (e.pointerType !== 'touch') return;
        pressingRef.current = false;
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const onRibbon = el?.closest('[data-bookmark-key]')?.getAttribute('data-bookmark-key') ?? null;
        const onBar = Boolean(el?.closest('[data-bookmark-bar]'));
        const over = onRibbon ?? (onBar ? pressedKey : null);
        setPressedKey(null);
        touchHandledRef.current = true;
        const target = over ? byKey.get(over) : undefined;
        if (target) jump(target);
      }}
      onPointerCancel={() => {
        pressingRef.current = false;
        setPressedKey(null);
      }}
      title={b.name}
      aria-busy={seeking === b.postId || undefined}
      aria-label={t('bookmarks.jumpLabel', { number: i + 1, name: b.name })}
      data-bookmark-priority={b.highPriority ? b.postId : undefined}
      className="mark-lift cursor-pointer touch-none"
    >
      <BookmarkRibbon
        scope={b.scope}
        highPriority={b.highPriority}
        number={i + 1}
        className={`h-14 w-[20.25px] ${b.highPriority ? 'bookmark-attention' : ''}`}
      />
    </button>
  );

  const column = (label: string, items: Bookmark[]) => (
    <BookmarkColumn label={label}>
      {items.length ? items.map(ribbon) : <span className="text-muted text-xs italic pb-2">{t('bookmarks.columnEmpty')}</span>}
    </BookmarkColumn>
  );

  return (
    <BookmarkBarFrame seeking={Boolean(seeking)} missing={Boolean(missing)} pressedName={pressed?.name ?? null}>
      {column(t('bookmarks.sharedColumn'), shared)}
      {column(t('bookmarks.privateColumn'), personal)}
    </BookmarkBarFrame>
  );
}
