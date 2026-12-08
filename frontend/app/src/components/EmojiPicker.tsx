// The emoji button of the message boxes. A chosen emoji is put into the text being written, and the picker
// itself sends nothing.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NoteMark } from './noteMarks';

const EMOJI_CATEGORIES: { key: string; emojis: string[] }[] = [
  {
    key: 'smileys',
    emojis: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🙂', '🙃', '😉', '😊', '😍', '😘', '😎', '🤔', '😐', '😴', '😮', '😢', '😭', '😡', '🤯', '🥳', '😱', '🙄', '😬', '🤗', '🤩'],
  },
  {
    key: 'gestures',
    emojis: ['👍', '👎', '👏', '🙌', '👊', '✊', '🤝', '🙏', '💪', '👌', '✌️', '🤞', '👋', '🤙'],
  },
  {
    key: 'hearts',
    emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💯', '⭐', '🔥', '✨', '🎉', '🎊'],
  },
  {
    key: 'symbols',
    emojis: ['✅', '❌', '⚠️', '❗', '❓', '➡️', '⏰', '📅', '🔒', '🔓', '📌', '📎', '🔔', '💬', '📊'],
  },
  {
    key: 'organizing',
    emojis: ['📣', '📢', '🚩', '🏭', '👷', '🗳️', '📝', '📄', '⚖️', '🕊️', '🎯', '📈'],
  },
];

export function EmojiPickerButton({
  onSelect,
  disabled,
  placement = 'bottom',
}: {
  onSelect: (emoji: string) => void;
  disabled?: boolean;
  placement?: 'top' | 'bottom';
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverPosition = placement === 'top' ? 'bottom-full mb-1' : 'top-full mt-1';

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-label={t('emoji.buttonLabel')}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t('emoji.buttonLabel')}
        className="mark-lift inline-flex items-center justify-center border-0 bg-transparent p-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <NoteMark
          name="faceHat"
          className="shrink-0 mt-[5px] mb-[-11px]"
          fill="var(--mark-pale)"
          secondaryFill="var(--color-gold)"
          detail="var(--color-on-gold)"
          shadow="var(--mark-shadow)"
          size={50}
        />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={t('emoji.pickerLabel')}
          className={`absolute z-20 ${popoverPosition} left-0 w-72 max-h-60 overflow-y-auto bg-surface border border-border rounded-md p-2 shadow-lg`}
        >
          {EMOJI_CATEGORIES.map((category) => (
            <div key={category.key} className="mb-2 last:mb-0">
              <div className="text-muted text-[11px] uppercase tracking-[0.4px] px-1 mb-1">
                {t(`emoji.category.${category.key}`)}
              </div>
              <div className="grid grid-cols-8 gap-0.5">
                {category.emojis.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onSelect(emoji);
                      setOpen(false);
                    }}
                    className="text-xl leading-none w-8 h-8 rounded hover:bg-bg cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function useCursorInsert(value: string, setValue: (next: string) => void) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const pendingCaret = useRef<number | null>(null);

  useEffect(() => {
    if (pendingCaret.current == null || !ref.current) return;
    const pos = pendingCaret.current;
    pendingCaret.current = null;
    ref.current.focus();
    ref.current.setSelectionRange(pos, pos);
  });

  function insert(text: string) {
    const textarea = ref.current;
    const start = textarea?.selectionStart ?? value.length;
    const end = textarea?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + text + value.slice(end);
    if (textarea && textarea.maxLength > 0 && next.length > textarea.maxLength) return;
    pendingCaret.current = start + text.length;
    setValue(next);
  }

  return { ref, insert };
}
