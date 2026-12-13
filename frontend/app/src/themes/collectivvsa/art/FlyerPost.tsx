// The flyer preview pinned to a drawn wooden post. Only the flyer itself is printed.
import { useEffect, useRef, useState } from 'react';
import type { FlyerPostProps } from '../../art';
import { mulberry32, sketchyRect } from './folderSketch';

const INK = 'var(--color-on-gold)';
const PAPER = '#ffffff';
const POST = 'var(--color-gold-dim)';
const PIN = 'var(--color-red)';
const TILT = -2.5;

const FLYER_MAX = 600;
const POST_MARGIN = 20;
const FLYER_INSET = 16;
const POST_SHADOW = 9;
const PAD_TOP = 34;
const TAB_ZONE = 82;
const PAD_BOTTOM = TAB_ZONE + 18 + POST_SHADOW;

function jitteredCircle(r: number, seed: number, jitter = 1): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  const r1 = r + j();
  return `M ${-r1},${j()} A ${r1},${r1} 0 1 0 ${r1},${j()} A ${r1},${r1} 0 1 0 ${-r1},${j()} Z`;
}

export function FlyerPost({ code, children }: FlyerPostProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const W = size.w;
  const H = size.h;

  const tabW = 66;
  const gap = 10;
  const tabH = TAB_ZONE - 12;
  const tabCount = W > 0 ? Math.max(3, Math.min(8, Math.floor((W * 0.92) / (tabW + gap)))) : 0;
  const tabsTotalW = tabCount * tabW + (tabCount - 1) * gap;
  const tabsStartX = (W - tabsTotalW) / 2;
  const tabFont = Math.max(8, Math.min(17, (tabH - 12) / Math.max(1, code.length * 0.6)));

  return (
    <div
      className="relative w-full"
      style={{ paddingTop: PAD_TOP, paddingBottom: PAD_BOTTOM, paddingLeft: POST_MARGIN + FLYER_INSET, paddingRight: POST_MARGIN + FLYER_INSET }}
    >
      <div
        aria-hidden="true"
        className="absolute border-2"
        style={{
          left: POST_MARGIN,
          right: POST_MARGIN,
          top: 0,
          bottom: POST_SHADOW,
          background: POST,
          backgroundImage: 'repeating-linear-gradient(90deg, rgba(0,0,0,0.10) 0 1px, transparent 1px 15px)',
          borderColor: INK,
          boxShadow: `${POST_SHADOW}px ${POST_SHADOW}px 0 ${INK}`,
        }}
      />

      <div
        ref={ref}
        data-flyer-tilt=""
        className="relative z-10 mx-auto w-full"
        style={{ maxWidth: FLYER_MAX, transform: `rotate(${TILT}deg)`, transformOrigin: 'center center' }}
      >
        {W > 0 && (
          <svg viewBox={`0 0 ${W} ${H + TAB_ZONE}`} width={W} height={H + TAB_ZONE} className="pointer-events-none absolute left-0 top-0 overflow-visible" style={{ zIndex: 0 }} aria-hidden="true">
            <path d={sketchyRect(W, H, 600, 2.4)} transform={`translate(${POST_SHADOW},${POST_SHADOW})`} fill={INK} />
            <path d={sketchyRect(W, H, 601, 2.6)} transform="translate(0.8,0.6)" fill="none" stroke={INK} strokeWidth={1.4} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
            <path d={sketchyRect(W, H, 602, 1.8)} fill={PAPER} stroke={INK} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />
            {Array.from({ length: tabCount }, (_, i) => {
              const tx = tabsStartX + i * (tabW + gap);
              return (
                <g key={i} transform={`translate(${tx},${H - 3}) rotate(${TILT * 0.5})`}>
                  <path d={sketchyRect(tabW, tabH, 690 + i, 1.3)} transform="translate(4,4)" fill={INK} />
                  <path d={sketchyRect(tabW, tabH, 701 + i, 1.3)} fill={PAPER} stroke={INK} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
                  <text x={tabW / 2} y={tabH / 2} textAnchor="middle" dominantBaseline="central" fontFamily="var(--font-hand)" fontWeight={700} fontSize={tabFont} fill={INK} transform={`rotate(-90, ${tabW / 2}, ${tabH / 2})`}>
                    {code}
                  </text>
                </g>
              );
            })}
          </svg>
        )}

        <div className="relative z-10">{children}</div>

        {W > 0 && (
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="pointer-events-none absolute left-0 top-0 overflow-visible" style={{ zIndex: 20 }} aria-hidden="true">
            {[[18, 11], [W - 18, 15]].map(([px, py], i) => (
              <g key={i} transform={`translate(${px},${py})`}>
                <path d={jitteredCircle(8, 800 + i, 0.8)} transform="translate(2.5,2.5)" fill={INK} />
                <path d={jitteredCircle(8, 810 + i, 0.8)} fill={PIN} stroke={INK} strokeWidth={1.6} />
                <circle cx={-1.8} cy={-1.8} r={2} fill="#ffffff" opacity={0.55} />
              </g>
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}
