// One Data tab section shown as an open folder around its records.
import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { OpenFolderProps } from '../../art';
import { sketchyRect, sketchyFolder } from './folderSketch';

const SHADOW = 8;
const TAB_X = 16;
const TAB_H = 38;
const PAPER_X = 18;
const PAPER_TOP_GAP = 16;
const PAPER_BOTTOM = 16;
const INSET = 6;
const PAPER_Y = TAB_H + PAPER_TOP_GAP;

const PAD_TOP = PAPER_Y + INSET;
const PAD_LEFT = PAPER_X + INSET;
const PAD_RIGHT = PAPER_X + INSET + SHADOW;
const PAD_BOTTOM = PAPER_BOTTOM + INSET + SHADOW;

export function OpenFolder({ color, title, children }: OpenFolderProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => flushSync(read));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className="relative"
      style={{ paddingTop: PAD_TOP, paddingRight: PAD_RIGHT, paddingBottom: PAD_BOTTOM, paddingLeft: PAD_LEFT }}
    >
      {size.w > 0 && size.h > 0 && <FolderFrame w={size.w} h={size.h} color={color} title={title} />}
      <div className="relative z-10">{children}</div>
    </div>
  );
}

function FolderFrame({ w, h, color, title }: { w: number; h: number; color: string; title: string }) {
  const folderW = w - SHADOW;
  const folderH = h - SHADOW;

  const desired = title.length * 17 * 0.58 + 26;
  const tabW = Math.max(88, Math.min(desired, folderW - TAB_X * 2));
  const labelFont = Math.min(17, (tabW - 18) / Math.max(1, title.length * 0.58));

  const paperW = folderW - PAPER_X * 2;
  const paperH = folderH - PAPER_BOTTOM - PAPER_Y;

  const folderPath = (seed: number, jitter: number) => sketchyFolder(folderW, folderH, TAB_X, tabW, TAB_H, seed, jitter);

  const rules: number[] = [];
  for (let ly = 34; ly < paperH - 10; ly += 24) rules.push(ly);

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="pointer-events-none absolute inset-0 h-full w-full"
      style={{ zIndex: 0 }}
      aria-hidden="true"
    >
      <path d={folderPath(10, 1.8)} transform={`translate(${SHADOW},${SHADOW})`} fill="var(--color-border)" />
      <path d={folderPath(21, 2.4)} transform="translate(0.7,0.5)" fill="none" stroke="var(--color-border)" strokeWidth={1.4} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
      <path d={folderPath(20, 1.9)} fill={color} stroke="var(--color-border)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
      <path d={sketchyRect(tabW - 6, TAB_H - 6, 30, 1.2)} transform={`translate(${TAB_X + 3},3)`} fill="var(--color-surface)" stroke="var(--color-border)" strokeWidth={1.3} strokeLinejoin="round" />
      <text x={TAB_X + tabW / 2} y={TAB_H / 2 + 1} textAnchor="middle" dominantBaseline="middle" className="font-hand" fontWeight={700} fontSize={labelFont} fill="var(--color-text)">
        {title}
      </text>
      <g transform={`translate(${PAPER_X},${PAPER_Y})`}>
        <path d={sketchyRect(paperW, paperH, 40, 1.4)} fill="var(--nb-paper)" stroke="var(--color-border)" strokeWidth={1.4} strokeLinejoin="round" />
        {rules.map((ly, i) => (
          <line key={i} x1={10} y1={ly} x2={paperW - 10} y2={ly} stroke="var(--color-border)" strokeWidth={1} opacity={0.14} />
        ))}
      </g>
    </svg>
  );
}
