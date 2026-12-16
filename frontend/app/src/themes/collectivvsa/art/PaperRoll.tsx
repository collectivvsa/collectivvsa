// The paper roll along a folded event card's lower edge: a roll lying across the card, its spiral end at the
// right, drawn at whatever size its box has, so it can shrink and grow while a card unrolls.
import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';

const TURNS = 1.75;
const SPIN_DEG = 540;
const PAD = 12;
const SHADOW = 5;

function spiral(r: number, turns: number, r0: number): string {
  const end = Math.PI;
  const start = end - turns * 2 * Math.PI;
  const n = Math.ceil(turns * 40);
  const points: string[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const angle = start + (end - start) * t;
    const radius = r0 + (r - r0) * t;
    points.push(`${(radius * Math.cos(angle)).toFixed(2)} ${(radius * Math.sin(angle)).toFixed(2)}`);
  }
  return `M${points.join(' L')}`;
}

export function PaperRoll({
  full,
  className,
  style,
  moving = false,
}: {
  full: number;
  className: string;
  style?: CSSProperties;
  moving?: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const clipId = `paper-roll-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setBox((now) => (now && now.w === w && now.h === h ? now : { w, h }));
    };
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  let drawing = null;
  if (box && box.w >= 4 && box.h >= 3) {
    const { w, h: d } = box;
    const y0 = 1;
    const y1 = d - 1;
    const ry = (d - 2) / 2;
    const rx = Math.max(0.6, d * 0.18);
    const xl = 1;
    const xr = w - 1;
    const outline = `M${xr} ${y0} L${xl} ${y0} A${rx} ${ry} 0 0 0 ${xl} ${y1} L${xr} ${y1}`;
    const band = (from: number, to: number, fill: string) => (
      <rect x={xl - rx - 2} y={d * from} width={w + rx + 4} height={d * (to - from) + 0.4} style={{ fill }} />
    );
    const r = Math.max(0, ry - 2.4);
    const angle = (1 - d / full) * SPIN_DEG;
    const ink = 'var(--color-border)';
    drawing = (
      <svg
        className="absolute"
        style={{ left: -PAD, top: -PAD, width: `calc(100% + ${2 * PAD}px)`, height: `calc(100% + ${2 * PAD}px)` }}
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <clipPath id={clipId}>
            <path d={`${outline} Z`} />
          </clipPath>
        </defs>
        <g transform={`translate(${PAD} ${PAD})`}>
          <g transform={`translate(${SHADOW} ${SHADOW})`} style={{ fill: ink, stroke: ink }}>
            <path d={`${outline} Z`} style={{ stroke: 'none' }} />
            <path d={outline} style={{ fill: 'none', strokeWidth: 2, strokeLinejoin: 'round' }} />
            <ellipse cx={xr} cy={d / 2} rx={rx} ry={ry} style={{ strokeWidth: 2 }} />
          </g>
          <g clipPath={`url(#${clipId})`}>
            {band(0, 0.24, 'var(--roll-light)')}
            {band(0.24, 0.62, 'var(--color-surface)')}
            {band(0.62, 1, 'var(--roll-shade)')}
          </g>
          <path d={outline} style={{ fill: 'none', stroke: ink, strokeWidth: 2, strokeLinejoin: 'round' }} />
          <ellipse cx={xr} cy={d / 2} rx={rx} ry={ry} style={{ fill: 'var(--roll-end)', stroke: ink, strokeWidth: 2 }} />
          <g transform={`translate(${xr} ${d / 2}) scale(${(rx / ry).toFixed(4)} 1) rotate(${angle.toFixed(1)})`}>
            <path
              d={spiral(r, TURNS, 0.18 * r)}
              vectorEffect="non-scaling-stroke"
              style={{ fill: 'none', stroke: ink, strokeWidth: 1.5, strokeLinecap: 'round' }}
            />
          </g>
        </g>
      </svg>
    );
  }

  return (
    <span ref={ref} aria-hidden="true" data-paper-roll={moving ? 'moving' : 'rest'} className={className} style={{ height: full, ...style }}>
      {drawing}
    </span>
  );
}
