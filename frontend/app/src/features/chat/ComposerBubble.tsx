// While a chat is anchored, the button that raises the composer, and the room kept under it so the last
// post, or the post being answered, stays in view. Visual only.
import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { MARK_DETAIL_INK, NoteMark } from '../../components/noteMarks';
import { useAnchor } from './anchorMode';

const AT_BOTTOM_SLACK = 48;

const DAYLIGHT = 8;

export function ComposerBubble() {
  const { t } = useTranslation();
  const { anchored, composerOpen, setComposerOpen, sheetHeight, revealPostId } = useAnchor();
  const roomRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const room = roomRef.current;
    if (!anchored || !composerOpen || sheetHeight <= 0 || !room) return;
    const box = room.closest<HTMLElement>('.chat-paper');
    if (!box) return;
    const boxRect = box.getBoundingClientRect();
    if (boxRect.height === 0) return;
    const covered = boxRect.bottom - sheetHeight;

    if (revealPostId) {
      const target = [...box.querySelectorAll<HTMLElement>('[data-post-id]')].find(
        (el) => el.dataset.postId === revealPostId && !el.parentElement?.closest('[data-post-id]'),
      );
      if (target) {
        const rect = target.getBoundingClientRect();
        if (rect.bottom > covered) box.scrollTop += rect.bottom - covered + DAYLIGHT;
        else if (rect.top < boxRect.top) box.scrollTop -= boxRect.top - rect.top + DAYLIGHT;
        return;
      }
    }

    const wasAtBottom = box.scrollTop >= box.scrollHeight - sheetHeight - box.clientHeight - AT_BOTTOM_SLACK;
    if (wasAtBottom) box.scrollTop = box.scrollHeight - box.clientHeight;
  }, [anchored, composerOpen, sheetHeight, revealPostId]);

  if (!anchored) return null;

  if (composerOpen) {
    return (
      <div
        ref={roomRef}
        aria-hidden="true"
        data-composer-room={Math.round(sheetHeight)}
        className="shrink-0"
        style={{ height: sheetHeight }}
      />
    );
  }

  return (
    <div className="pointer-events-none sticky bottom-0 z-20 flex justify-end pt-4">
      <button
        type="button"
        onClick={() => setComposerOpen(true)}
        title={t('chat.anchor.openComposer')}
        aria-label={t('chat.anchor.openComposer')}
        className="pointer-events-auto mark-lift inline-flex cursor-pointer items-center justify-center rounded-full border-2 border-border bg-gold p-2 shadow-[3px_3px_0_var(--color-border)]"
      >
        <NoteMark
          name="bubble"
          size={28}
          fill="var(--mark-paper)"
          detail={MARK_DETAIL_INK}
          shadow="var(--color-border)"
          className="shrink-0"
        />
      </button>
    </div>
  );
}
