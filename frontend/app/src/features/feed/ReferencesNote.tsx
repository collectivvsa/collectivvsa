// The note at the top of a chat saying how many messages reference the reader, with buttons that walk them
// oldest first. Dismissing clears the whole note.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import type { ReferenceEntry } from '../../api/references';

export function ReferencesNote({
  entries,
  total,
  onJump,
  onDismiss,
  dismissing = false,
  seeking = null,
}: {
  entries: ReferenceEntry[];
  total: number;
  onJump: (target: { id: string; createdAt: string }) => void;
  onDismiss: () => void;
  dismissing?: boolean;
  seeking?: string | null;
}) {
  const { t } = useTranslation();
  const [cursor, setCursor] = useState(-1);

  if (total === 0 || entries.length === 0) return null;

  const go = (next: number) => {
    const clamped = Math.max(0, Math.min(entries.length - 1, next));
    const entry = entries[clamped];
    if (!entry) return;
    setCursor(clamped);
    onJump({ id: entry.postId, createdAt: entry.createdAt });
  };

  const current = cursor >= 0 ? entries[cursor] : null;
  const atStart = cursor <= 0;
  const atEnd = cursor >= entries.length - 1;

  return (
    <div
      role="note"
      className="mb-2 flex flex-wrap items-center gap-2 rounded-md border border-gold/40 bg-note-bg px-3 py-2 text-[13px] text-note-fg"
    >
      <Mark name="warning" className="h-4 w-auto shrink-0" fill="var(--mark-gold)" />
      <span className="min-w-0 flex-1">
        {t('references.heading', { count: total })}
        {current && (
          <span className="text-muted">
            {' · '}
            {t('references.position', { index: cursor + 1, count: entries.length })}
            {' · '}
            {t(current.kind === 'reply' ? 'references.kindReply' : 'references.kindMention')}
          </span>
        )}
        {total > entries.length && <span className="text-muted">{' · '}{t('references.walkCapped', { count: entries.length })}</span>}
      </span>
      {seeking && <span className="text-muted">{t('references.seeking')}</span>}
      <span className="flex shrink-0 items-center gap-1">
        <button type="button" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border/50 bg-surface text-text transition-colors hover:border-gold disabled:cursor-not-allowed disabled:opacity-40" onClick={() => go(cursor - 1)} disabled={atStart} title={t('references.prev')} aria-label={t('references.prev')}>
          <Mark name="chevronUp" className="h-3.5 w-auto" />
        </button>
        <button type="button" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border/50 bg-surface text-text transition-colors hover:border-gold disabled:cursor-not-allowed disabled:opacity-40" onClick={() => go(cursor + 1)} disabled={atEnd && cursor >= 0} title={t('references.next')} aria-label={t('references.next')}>
          <Mark name="chevronDown" className="h-3.5 w-auto" />
        </button>
        <button type="button" className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border/50 bg-surface text-text transition-colors hover:border-gold disabled:cursor-not-allowed disabled:opacity-40" onClick={onDismiss} disabled={dismissing} title={t('references.dismiss')} aria-label={t('references.dismiss')}>
          <Mark name="close" className="h-3.5 w-auto" />
        </button>
      </span>
    </div>
  );
}
