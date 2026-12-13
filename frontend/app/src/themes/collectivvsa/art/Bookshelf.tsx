// The Documents tab drawn as a bookshelf: one book for each document, and a button to add one.
import { type KeyboardEvent } from 'react';
import type { DocumentSummary } from '../../../api/types';
import type { BookshelfProps } from '../../art';
import { SKETCH_ACCENTS as BOOK_COLORS } from '../../../theme/accents';

export const BOOK_CHECK = 22;

export const CHECK_X = -BOOK_CHECK * 0.4;
export const CHECK_Y = -BOOK_CHECK * 0.35;

export function checkCentre(b: { x: number; y: number; w: number; h: number; rot: number }): { x: number; y: number } {
  const dx = CHECK_X + BOOK_CHECK / 2 - b.w / 2;
  const dy = CHECK_Y + BOOK_CHECK / 2 - b.h / 2;
  const a = (b.rot * Math.PI) / 180;
  return {
    x: b.x + b.w / 2 + dx * Math.cos(a) - dy * Math.sin(a),
    y: b.y + b.h / 2 + dx * Math.sin(a) + dy * Math.cos(a),
  };
}

const pct = (n: number) => `${n * 100}%`;

function mulberry32(seed: number): () => number {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sketchyRect(w: number, h: number, seed: number, jitter = 2.2): string {
  const rnd = mulberry32(seed);
  const r = Math.min(6, h * 0.06);
  const jx = () => (rnd() - 0.5) * jitter;
  const jy = () => (rnd() - 0.5) * jitter;
  return (
    `M ${r + jx()},${jy()} L ${w - r + jx()},${jy()} ` +
    `Q ${w + jx()},${jy()} ${w + jx()},${r + jy()} L ${w + jx()},${h - r + jy()} ` +
    `Q ${w + jx()},${h + jy()} ${w - r + jx()},${h + jy()} L ${r + jx()},${h + jy()} ` +
    `Q ${jx()},${h + jy()} ${jx()},${h - r + jy()} L ${jx()},${r + jy()} ` +
    `Q ${jx()},${jy()} ${r + jx()},${jy()} Z`
  );
}

const VIEW_W = 460;
const SHELF_X = 18;
const SHELF_W = VIEW_W - SHELF_X * 2;
const SHELF_H = 16;
const STACK_LEFT = 30;
const STACK_RIGHT = 384;
const POT_X = 398;

interface PlacedBook {
  doc: DocumentSummary;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  color: string;
  seed: number;
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

function Book({ book, onOpen }: { book: PlacedBook; onOpen: (id: string) => void }) {
  const { doc, x, y, w, h, rot, color, seed } = book;
  const rnd = mulberry32(seed + 7);
  const blobW = w * 0.62;
  const blobH = h * 0.62;
  const fontSize = Math.max(7, blobH * 0.52);
  const open = () => onOpen(doc.id);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      open();
    }
  };
  const badge = doc.openSuggestionCount ?? 0;
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={doc.title}
      onClick={open}
      onKeyDown={onKey}
      transform={`translate(${x},${y}) rotate(${rot}, ${w / 2}, ${h / 2})`}
      className="cursor-pointer outline-none transition-opacity hover:opacity-85 focus-visible:opacity-70"
    >
      <title>{doc.title}</title>
      <path d={sketchyRect(w, h, seed + 1, 2.4)} transform="translate(2.5,2.5)" fill="var(--color-border)" stroke="none" />
      <path d={sketchyRect(w, h, seed, 1.9)} fill={color} stroke="var(--color-border)" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
      {[-1, 1].map((dir, i) => {
        const ly = h * 0.5 + dir * h * 0.4 + (rnd() - 0.5) * 1.5;
        const lStart = w * 0.1 + (rnd() - 0.5) * 3;
        const lEnd = w * (0.3 + rnd() * 0.2);
        return <path key={i} d={`M ${lStart},${ly} L ${lEnd},${ly}`} stroke="var(--color-border)" strokeWidth={1} opacity={0.5} strokeLinecap="round" fill="none" />;
      })}
      <path d={sketchyRect(blobW, blobH, seed + 20, 1.4)} transform={`translate(${(w - blobW) / 2},${(h - blobH) / 2})`} fill="var(--color-surface)" stroke="var(--color-border)" strokeWidth={1.1} strokeLinejoin="round" />
      <text x={w / 2} y={h / 2} textAnchor="middle" dominantBaseline="middle" className="font-hand pointer-events-none" fontWeight={700} fontSize={fontSize} fill="var(--color-text)">
        {truncate(doc.title, Math.max(6, Math.floor(blobW / (fontSize * 0.5))))}
      </text>
      {badge > 0 && (
        <g transform={`translate(${w - 6},4)`} className="pointer-events-none">
          <circle r={6.5} fill="var(--color-red)" stroke="var(--color-border)" strokeWidth={1} />
          <text textAnchor="middle" dominantBaseline="central" fontSize={8} fontWeight={700} fill="var(--color-bg)">
            {badge > 9 ? '9+' : badge}
          </text>
        </g>
      )}
    </g>
  );
}

function Plant({ shelfY, onCreate, addLabel }: { shelfY: number; onCreate?: () => void; addLabel: string }) {
  const interactive = Boolean(onCreate);
  const onKey = (e: KeyboardEvent) => {
    if (onCreate && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      onCreate();
    }
  };
  return (
    <g
      transform={`translate(${POT_X},${shelfY - 34})`}
      {...(interactive
        ? { role: 'button', tabIndex: 0, 'aria-label': addLabel, onClick: onCreate, onKeyDown: onKey, className: 'cursor-pointer outline-none transition-opacity hover:opacity-80 focus-visible:opacity-70' }
        : { 'aria-hidden': true })}
    >
      {interactive && <title>{addLabel}</title>}
      <rect x={-6} y={-18} width={44} height={54} fill="transparent" />
      <path d={sketchyRect(24, 22, 701, 1.8)} transform="translate(5.5,14.5)" fill="var(--color-border)" stroke="none" />
      <path d={sketchyRect(24, 22, 701, 1.8)} transform="translate(3,12)" fill="var(--color-red)" stroke="var(--color-border)" strokeWidth={1.7} strokeLinejoin="round" strokeLinecap="round" />
      {[810, 811, 812].map((s, i) => {
        const rnd = mulberry32(s);
        const dir = i - 1;
        return <path key={s} d={`M 15,12 Q ${15 + dir * (8 + rnd() * 4)},${-4 - rnd() * 6} ${15 + dir * (2 + rnd() * 3)},${-14 - rnd() * 4}`} fill="none" stroke="var(--color-green)" strokeWidth={2.2} strokeLinecap="round" />;
      })}
      {interactive && (
        <g transform="translate(28,-2)">
          <circle r={8} fill="var(--color-gold)" stroke="var(--color-border)" strokeWidth={1.4} />
          <path d="M -3.5,0 L 3.5,0 M 0,-3.5 L 0,3.5" stroke="var(--color-on-gold)" strokeWidth={1.8} strokeLinecap="round" />
        </g>
      )}
    </g>
  );
}

export function Bookshelf({ documents, onOpen, onCreate, addLabel, verifiedCheck }: BookshelfProps) {
  const numStacks = documents.length >= 2 ? 2 : 1;
  const colW = (STACK_RIGHT - STACK_LEFT) / numStacks;
  const cursorByCol = new Array(numStacks).fill(0);
  const perColCount = new Array(numStacks).fill(0);

  const sized = documents.map((doc, i) => {
    const col = i % numStacks;
    const idxInCol = perColCount[col]++;
    const seed = 200 + col * 37 + idxInCol * 11;
    const rnd = mulberry32(seed + 3);
    const w = Math.min(colW - 12, 96 + rnd() * 44);
    const h = 20 + Math.floor(rnd() * 9);
    const rot = idxInCol === 0 ? 0 : Math.max(-8, Math.min(8, (rnd() - 0.5) * (3 + idxInCol * 2)));
    const xJitter = idxInCol === 0 ? 0 : (rnd() - 0.5) * 12;
    const heightFromShelf = cursorByCol[col] + h;
    cursorByCol[col] += h + 1.5;
    return { doc, col, idxInCol, w, h, rot, seed, xJitter, heightFromShelf };
  });

  const maxStackH = cursorByCol.length ? Math.max(0, ...cursorByCol) : 0;
  const shelfY = 14 + Math.max(maxStackH, 52);
  const viewH = shelfY + SHELF_H + 10;

  const books: PlacedBook[] = sized.map((b) => ({
    doc: b.doc,
    x: STACK_LEFT + b.col * colW + b.xJitter,
    y: shelfY - b.heightFromShelf,
    w: b.w,
    h: b.h,
    rot: b.rot,
    color: BOOK_COLORS[(b.col + b.idxInCol) % BOOK_COLORS.length]!,
    seed: b.seed,
  }));

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${VIEW_W} ${viewH}`} className="h-auto w-full overflow-visible" role="group" aria-label="Documents shelf">
        <g transform={`translate(${SHELF_X},${shelfY})`}>
          <path d={sketchyRect(SHELF_W, SHELF_H, 900, 2.5)} transform="translate(3.5,3.5)" fill="var(--color-border)" stroke="none" />
          <path d={sketchyRect(SHELF_W, SHELF_H, 901, 2)} fill="var(--color-surface)" stroke="var(--color-border)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        </g>
        {[0.3, 0.6, 0.85].map((frac, i) => {
          const rnd = mulberry32(950 + i);
          const y = shelfY + SHELF_H * frac + (rnd() - 0.5) * 2;
          const y2 = y + (rnd() - 0.5) * 2.5;
          return <path key={i} d={`M ${SHELF_X + 10},${y} C ${SHELF_X + SHELF_W * 0.35},${y2} ${SHELF_X + SHELF_W * 0.65},${y} ${SHELF_X + SHELF_W - 10},${y2}`} stroke="var(--color-border)" strokeWidth={1} opacity={0.4} strokeLinecap="round" fill="none" />;
        })}

        {books.map((b) => (
          <Book key={b.doc.id} book={b} onOpen={onOpen} />
        ))}

        <Plant shelfY={shelfY} onCreate={onCreate} addLabel={addLabel} />
      </svg>

      {books.some((b) => b.doc.verifiedOnly) && (
        <div className="pointer-events-none absolute left-0 top-0 w-full" style={{ aspectRatio: `${VIEW_W} / ${viewH}` }}>
          {books
            .filter((b) => b.doc.verifiedOnly)
            .map((b) => {
              const at = checkCentre(b);
              return (
                <div
                  key={`check-${b.doc.id}`}
                  className="pointer-events-auto absolute"
                  style={{
                    left: pct((at.x - BOOK_CHECK / 2) / VIEW_W),
                    top: pct((at.y - BOOK_CHECK / 2) / viewH),
                    width: pct(BOOK_CHECK / VIEW_W),
                    height: pct(BOOK_CHECK / viewH),
                  }}
                >
                  {verifiedCheck(BOOK_CHECK, b.rot)}
                </div>
              );
            })}
        </div>
      )}
    </div>
  );
}
