// The plain theme's organizer guide: the board, its heading, the phases and each step. The steps and their
// wording come from the shared guide.
import type {
  GuideAccent,
  GuideBoardProps,
  GuideFlowProps,
  GuideFrameProps,
  GuideIntroProps,
  GuideLearnNoteProps,
  GuideNoteProps,
  GuideTitleProps,
} from '../../art';
import { ATTACH_RESERVE, STACK_RESERVE } from '../../../features/organizer/guideLayout';
import { LINE_ART } from '../icons';
import { LineIcon, LineNoteMark } from '../LineMark';

const ACCENT: Record<GuideAccent, string> = {
  teal: 'var(--color-teal)',
  gold: 'var(--color-gold)',
  goldSub: 'var(--color-gold)',
  red: 'var(--color-red)',
  redSub: 'var(--color-red)',
  paper: 'var(--color-border)',
  tan: 'var(--color-gold-dim)',
};

export function PlainGuideBoard({ boardRef, collapsed, onExpand, children }: GuideBoardProps) {
  return (
    <div
      ref={boardRef}
      onClick={collapsed ? onExpand : undefined}
      className={`relative mb-6 rounded-xl border border-border bg-surface px-5 pt-4 shadow-sm sm:px-6 ${collapsed ? 'cursor-pointer pb-4' : 'pb-6'}`}
    >
      {children}
    </div>
  );
}

export function PlainGuideTitle({ collapsed, onToggle, heading, expandLabel, collapseLabel, chevron }: GuideTitleProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      className="flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent p-0 text-left hover:opacity-80"
    >
      <span className="flex items-center gap-2.5 font-display text-lg font-semibold text-text">
        <LineIcon node={LINE_ART.compass} className="h-6 w-6 shrink-0 text-teal" />
        {heading}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted">
        {collapsed ? expandLabel : collapseLabel}
        {chevron}
      </span>
    </button>
  );
}

export function PlainGuideIntro({ children }: GuideIntroProps) {
  return <p className="mb-4 text-sm leading-snug text-muted">{children}</p>;
}

export function PlainGuideFrame({ label, children }: GuideFrameProps) {
  return (
    <div className="relative mt-3 rounded-lg border border-border px-4 pb-4 pt-6">
      <span className="absolute -top-2.5 left-3 bg-surface px-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{label}</span>
      {children}
    </div>
  );
}

export function PlainGuideNote({ accent, step, title, body, sub, attached, attachedStacked, emphasis, disabled, onClick }: GuideNoteProps) {
  const reserve = attachedStacked ? STACK_RESERVE : attached ? ATTACH_RESERVE : '';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`relative block h-full w-full rounded-lg border border-border bg-surface text-left transition ${
        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-gold'
      } ${sub ? 'px-3 py-2.5' : 'px-3.5 py-3'} ${reserve}`}
      style={{ borderLeft: `4px solid ${disabled ? 'var(--color-border)' : ACCENT[accent]}` }}
    >
      <span className="flex items-center gap-2">
        {!sub && <span className="shrink-0 font-mono text-[11px] font-semibold uppercase tracking-wide text-muted">{step}</span>}
        <span className={`font-display font-semibold leading-snug text-text ${emphasis ? 'text-[16px]' : sub ? 'text-[13px]' : 'text-[14px]'}`}>{title}</span>
      </span>
      <span className="mt-1 block text-[12px] leading-snug text-muted">{body}</span>
    </button>
  );
}

export function PlainGuideLearnNote({ title, mark, href, children }: GuideLearnNoteProps) {
  const inner = (
    <>
      {(title || mark) && (
        <div className="mb-1 flex items-center gap-3">
          <span className="min-w-0 flex-1 font-display text-[14px] font-semibold leading-snug text-text">{title}</span>
          {mark && <LineNoteMark name={mark} fill="var(--color-teal)" size={24} className="shrink-0 text-teal" />}
        </div>
      )}
      <div className="text-text">{children}</div>
    </>
  );
  const className = 'block h-full w-full rounded-lg border border-border bg-surface px-3.5 py-3 text-left';
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={`${className} hover:border-gold`}>
      {inner}
    </a>
  ) : (
    <div className={className}>{inner}</div>
  );
}

export function PlainGuideFlow({ caption }: GuideFlowProps) {
  return (
    <div className="flex flex-col items-center py-2 text-muted" aria-hidden="true">
      <LineIcon node={LINE_ART.arrowDown} className="h-5 w-5" />
      {caption && <span className="text-xs">{caption}</span>}
    </div>
  );
}
