// The plain theme's feed pieces: the bookmark clip and ribbon, the reply mark and the note's actions
// corner.
import type { BookmarkClipProps, BookmarkRibbonProps, NoteFoldProps } from '../../art';
import { LINE_ART, LINE_MARKS } from '../icons';
import { LineIcon } from '../LineMark';

export function PlainBookmarkClip({ className, title }: BookmarkClipProps) {
  return (
    <span className={`inline-flex items-center justify-center ${className ?? ''}`} aria-hidden={title ? undefined : true} title={title}>
      <LineIcon node={LINE_MARKS.clip} className="h-full w-full" />
    </span>
  );
}

export function PlainBookmarkRibbon({ scope, highPriority = false, number, className }: BookmarkRibbonProps) {
  const fill = highPriority ? 'var(--color-red)' : scope === 'global' ? 'var(--color-teal)' : 'var(--color-gold)';
  const ink = highPriority ? 'var(--color-on-red)' : scope === 'global' ? 'var(--color-on-teal)' : 'var(--color-on-gold)';
  return (
    <span className={`inline-flex justify-center ${className ?? ''}`} aria-hidden="true">
      <svg viewBox="0 0 20 30" className="h-full w-full">
        <path d="M3 1h14a2 2 0 0 1 2 2v26H1V3a2 2 0 0 1 2-2z" fill={fill} />
        <text x="10" y="13.5" textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="600" fill={ink}>
          {number}
        </text>
      </svg>
    </span>
  );
}

export function PlainReplyAlertMark() {
  return <LineIcon node={LINE_MARKS.warning} className="h-full w-full" />;
}

export function PlainNoteFold(_props: NoteFoldProps) {
  return (
    <span
      aria-hidden="true"
      className="plain-note-more pointer-events-none absolute flex items-center justify-center rounded text-muted"
      style={{ top: 2, right: 2, width: '28px', height: '28px' }}
    >
      <LineIcon node={LINE_ART.more} className="h-5 w-5" />
    </span>
  );
}
