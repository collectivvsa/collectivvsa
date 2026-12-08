// A suggestion shown as the formatted document with each change marked in place, to be kept or switched
// off one at a time. What is saved still comes from the merge, not from this view.
import { Fragment, type ReactNode } from 'react';
import { renderMarkdownDecorated, type BlockOverride } from './markdown';
import type { DiffPart } from './trackChanges';

type Plan = {
  source: string;
  added: Span[];
  removed: Span[];
};

type Span = { start: number; end: number; change: number };

export function planChanges(parts: DiffPart[]): Plan {
  let source = '';
  let change = 0;
  const added: Span[] = [];
  const removed: Span[] = [];
  for (const part of parts) {
    if (!part.added && !part.removed) {
      source += part.value;
      continue;
    }
    const span = { start: source.length, end: source.length + part.value.length, change };
    change += 1;
    source += part.value;
    (part.added ? added : removed).push(span);
  }
  return { source, added, removed };
}

export function markClass(kind: 'added' | 'removed', accepted: boolean): string {
  if (kind === 'added') {
    return accepted
      ? 'bg-gold/30 text-text underline decoration-2 decoration-gold underline-offset-2'
      : 'bg-border/10 text-muted line-through decoration-2 decoration-muted';
  }
  return accepted
    ? 'bg-red/20 text-red line-through decoration-2 decoration-red/70'
    : 'bg-border/10 text-muted';
}

export function renderDocumentWithChanges({
  parts,
  decisions,
  onToggle,
  toggleTitle,
  blocks,
}: {
  parts: DiffPart[];
  decisions: Record<number, boolean>;
  onToggle: (change: number) => void;
  toggleTitle: string;
  blocks?: BlockOverride[];
}): ReactNode {
  const plan = planChanges(parts);
  const accepted = (change: number) => decisions[change] ?? true;

  const mark = (kind: 'added' | 'removed', change: number, text: string, key: string) => (
    <button
      key={key}
      type="button"
      onClick={() => onToggle(change)}
      title={toggleTitle}
      data-doc-change={change}
      data-doc-tone={accepted(change) ? kind : 'off'}
      className={`rounded px-0.5 cursor-pointer ${markClass(kind, accepted(change))}`}
    >
      {text}
    </button>
  );

  const spans = [
    ...plan.added.map((span) => ({ ...span, kind: 'added' as const })),
    ...plan.removed.map((span) => ({ ...span, kind: 'removed' as const })),
  ].sort((x, y) => x.start - y.start);

  return renderMarkdownDecorated(
    plan.source,
    (text, start, end, key) => {
      const out: ReactNode[] = [];
      let at = start;
      let piece = 0;
      const slice = (from: number, to: number) => text.slice(from - start, to - start);

      for (const span of spans) {
        if (span.end <= at || span.start >= end) continue;
        const from = Math.max(span.start, at);
        const to = Math.min(span.end, end);
        if (to <= from) continue;
        if (from > at) out.push(<Fragment key={`${key}-p${piece++}`}>{slice(at, from)}</Fragment>);
        out.push(mark(span.kind, span.change, slice(from, to), `${key}-m${piece++}`));
        at = to;
      }
      if (at < end) out.push(<Fragment key={`${key}-p${piece++}`}>{slice(at, end)}</Fragment>);
      return out.length ? out : text;
    },
    blocks,
  );
}
