// The @ picker in a composer. Names come from the organizers and from the authors of the posts already
// loaded, never from a search of members, and the reader's own name is left out.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import type { Post } from '../../api/types';
import { shownName } from '../../crypto/openedNames';

const AT_CARET = /@([a-zA-Z0-9_.-]{0,32})$/;

const MAX_SUGGESTIONS = 6;

const MENTIONABLE = /^[a-zA-Z0-9_.-]{3,32}$/;

// An author's name is offered only once their sealed name opens and checks under their handle, and only if
// it follows the username rule.
export function mentionCandidates(posts: Post[], myUsername: string | null, always: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of always) {
    const key = name.toLowerCase();
    if (!name || seen.has(key) || (myUsername && key === myUsername.toLowerCase())) continue;
    if (!MENTIONABLE.test(name)) continue;
    seen.add(key);
    out.push(name);
  }
  for (let i = posts.length - 1; i >= 0; i -= 1) {
    const post = posts[i];
    const name = post ? shownName(post.authorName, post.authorUsername, post.authorType === 'participant' ? (post.authorHandle ?? '') : null) : null;
    if (!name || !MENTIONABLE.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key) || (myUsername && key === myUsername.toLowerCase())) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

export function useMentionPicker({
  value,
  onChange,
  candidates,
  textareaRef,
}: {
  value: string;
  onChange: (next: string) => void;
  candidates: string[];
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const ref = textareaRef;
  const [active, setActive] = useState<{ start: number; prefix: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const pendingCaret = useRef<number | null>(null);
  useEffect(() => {
    if (pendingCaret.current == null || !ref.current) return;
    const pos = pendingCaret.current;
    pendingCaret.current = null;
    ref.current.focus();
    ref.current.setSelectionRange(pos, pos);
  });
  const matches = useMemo(() => {
    if (!active) return [];
    const prefix = active.prefix.toLowerCase();
    return candidates.filter((c) => c.toLowerCase().startsWith(prefix)).slice(0, MAX_SUGGESTIONS);
  }, [active, candidates]);

  const sync = (next: string, caret: number | null) => {
    if (caret === null) {
      setActive(null);
      return;
    }
    const m = AT_CARET.exec(next.slice(0, caret));
    if (!m) {
      setActive(null);
      return;
    }
    setActive({ start: caret - m[0].length, prefix: m[1] ?? '' });
    setHighlight(0);
  };

  const handleChange = (next: string, caret: number | null) => {
    onChange(next);
    sync(next, caret);
  };

  const choose = (name: string) => {
    if (!active) return;
    const el = ref.current;
    const caret = el ? el.selectionStart : active.start + active.prefix.length + 1;
    const inserted = `@${name} `;
    const next = value.slice(0, active.start) + inserted + value.slice(caret);
    if (el && el.maxLength > 0 && next.length > el.maxLength) {
      setActive(null);
      return;
    }
    pendingCaret.current = active.start + inserted.length;
    onChange(next);
    setActive(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!active || matches.length === 0) return false;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => (h + 1) % matches.length);
      return true;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => (h - 1 + matches.length) % matches.length);
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      choose(matches[highlight] ?? matches[0]!);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setActive(null);
      return true;
    }
    return false;
  };

  return {
    open: active !== null && matches.length > 0,
    matches,
    highlight,
    handleChange,
    onKeyDown,
    choose,
    close: () => setActive(null),
  };
}

export function MentionList({
  matches,
  highlight,
  onChoose,
  placement = 'above',
  label,
  hint,
  id,
}: {
  matches: string[];
  highlight: number;
  onChoose: (name: string) => void;
  placement?: 'above' | 'below';
  label?: string;
  hint?: string | null;
  id?: string;
}) {
  const { t } = useTranslation();
  if (matches.length === 0) return null;
  const hintText = hint === undefined ? t('references.mentionsHint') : hint;
  return (
    <div
      id={id}
      role="listbox"
      aria-label={label ?? t('references.mentionsHeading')}
      className={`absolute left-0 z-20 w-full max-w-[280px] overflow-hidden rounded-md border border-border bg-surface shadow-[3px_3px_0_var(--color-border)] ${
        placement === 'above' ? 'bottom-full mb-1' : 'top-full mt-1'
      }`}
    >
      {hintText && <div className="border-b border-border/40 px-2.5 py-1.5 text-[11px] text-muted">{hintText}</div>}
      {matches.map((name, i) => (
        <button
          key={name}
          type="button"
          role="option"
          aria-selected={i === highlight}
          onMouseDown={(e) => {
            e.preventDefault();
            onChoose(name);
          }}
          className={`block w-full cursor-pointer border-0 px-2.5 py-1.5 text-left text-[14px] ${
            i === highlight ? 'bg-gold/20 text-text' : 'bg-transparent text-text hover:bg-border/10'
          }`}
        >
          @{name}
        </button>
      ))}
    </div>
  );
}
