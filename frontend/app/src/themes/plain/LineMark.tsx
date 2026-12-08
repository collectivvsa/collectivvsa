// The plain theme's marks: line icons drawn in the text colour.
import { createElement } from 'react';
import type { MarkProps } from '../../components/marks';
import type { NoteMarkProps } from '../../components/noteMarks';
import { cardMarkOffset } from '../../components/cardMark';
import { CARD_MARK_BANDS } from './cardMarkBands';
import type { Theme as Mode } from '../../theme/theme';
import { LINE_MARKS, LINE_NOTE_MARKS, type IconNode } from './icons';

function draw(node: IconNode) {
  return node.map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }));
}

const LINE = { fill: 'none', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function LineIcon({ node, className }: { node: IconNode; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false" stroke="currentColor" {...LINE}>
      {draw(node)}
    </svg>
  );
}

const FRAME = { w: 24, h: 24 } as const;

export function lineMarkFrame(): { readonly w: number; readonly h: number } {
  return FRAME;
}

export function LineMark({ name, className = 'h-8 w-auto', fill, style, hollow }: MarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      style={style}
      data-mark={name}
      data-hollow={hollow ? 'true' : undefined}
      aria-hidden="true"
      focusable="false"
      stroke={fill ?? 'currentColor'}
      {...LINE}
    >
      {draw(LINE_MARKS[name])}
    </svg>
  );
}

export function LineNoteMark({ name, size = 52, className, style, card }: NoteMarkProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      style={card ? { ...style, marginTop: cardMarkOffset(CARD_MARK_BANDS[card]) } : style}
      data-note-mark={name}
      aria-hidden="true"
      focusable="false"
      stroke="currentColor"
      {...LINE}
    >
      {draw(LINE_NOTE_MARKS[name])}
    </svg>
  );
}

export function PlainWordmark({ alt }: { mode: Mode; alt: string }) {
  return <span className="flex h-[90px] items-center font-display text-4xl font-bold tracking-tight text-text">{alt}</span>;
}
