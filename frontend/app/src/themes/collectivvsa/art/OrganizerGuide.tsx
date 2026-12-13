// The organizer guide's drawn pieces: its board, its introduction, its phases and the arrows between them.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
import { EmblemNoteMark as NoteMark } from '../EmblemNoteMark';

const COMPASS_VIEW_BOX = '-6.2 -3.0 336.6 336.6';
const COMPASS_BODY = 'M 160,56 A 104,104 0 1 1 159.9,56 Z';
const COMPASS_NEEDLE = 'M 202.4,99.4 L 177.2,172.0 L 133.7,197.6 L 142.8,148.0 Z';
const COMPASS_TICKS = { d: 'M 160.0,90.0 L 160.0,68.0 M 230.0,160.0 L 252.0,160.0 M 160.0,230.0 L 160.0,252.0 M 90.0,160.0 L 68.0,160.0', width: 6 };
const COMPASS_DISC_FILL = '#c68e2a';
const COMPASS_NEEDLE_FILL = 'var(--nb-paper)';

const MARK_SHADOW_X = 8;
const MARK_SHADOW_Y = 14;
const MARK_STROKE = 6;

function CompassMark() {
  const ink = 'var(--color-border)';
  const shadow = `translate(${MARK_SHADOW_X},${MARK_SHADOW_Y})`;
  const stroke = { stroke: ink, strokeWidth: MARK_STROKE, strokeLinejoin: 'round' } as const;
  return (
    <span className="relative -top-2 -left-2 grid h-8 w-8 shrink-0 place-items-center">
      <svg
        viewBox={COMPASS_VIEW_BOX}
        className="h-12 w-12"
        overflow="visible"
        aria-hidden
        focusable="false"
      >
        <g transform={shadow} fill={ink}>
          <path d={COMPASS_BODY} />
        </g>
        <path d={COMPASS_BODY} fill={COMPASS_DISC_FILL} {...stroke} />
        <g transform={shadow} fill={ink}>
          <path d={COMPASS_NEEDLE} />
        </g>
        <path d={COMPASS_NEEDLE} fill={COMPASS_NEEDLE_FILL} {...stroke} />
        <path
          d={COMPASS_TICKS.d}
          fill="none"
          stroke={ink}
          strokeWidth={COMPASS_TICKS.width}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

type Accent = GuideAccent;
const NOTE_FILL: Record<Accent, string> = {
  gold: 'var(--color-gold)',
  goldSub: 'color-mix(in oklab, var(--color-gold) 82%, var(--color-border) 18%)',
  teal: 'var(--color-teal)',
  red: 'var(--color-red)',
  redSub: 'color-mix(in oklab, var(--color-red) 82%, var(--color-border) 18%)',
  paper: 'var(--nb-paper)',
  tan: 'var(--color-gold-dim)',
};
const NOTE_TEXT: Record<Accent, string> = {
  gold: 'text-on-gold',
  goldSub: 'text-on-gold',
  teal: 'text-bg',
  red: 'text-bg',
  redSub: 'text-bg',
  paper: 'text-text',
  tan: 'text-bg',
};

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

function sketchyRectPath(w: number, h: number, seed: number, jitter: number): string {
  const rnd = mulberry32(seed);
  const r = Math.min(18, h * 0.28);
  const jx = () => (rnd() - 0.5) * jitter;
  const jy = () => (rnd() - 0.5) * jitter;
  return (
    `M ${r + jx()},${jy()} ` +
    `L ${w - r + jx()},${jy()} ` +
    `Q ${w + jx()},${jy()} ${w + jx()},${r + jy()} ` +
    `L ${w + jx()},${h - r + jy()} ` +
    `Q ${w + jx()},${h + jy()} ${w - r + jx()},${h + jy()} ` +
    `L ${r + jx()},${h + jy()} ` +
    `Q ${jx()},${h + jy()} ${jx()},${h - r + jy()} ` +
    `L ${jx()},${r + jy()} ` +
    `Q ${jx()},${jy()} ${r + jx()},${jy()} Z`
  );
}

function paperRect(w: number, h: number, seed: number, jitter = 3): string {
  const rnd = mulberry32(seed);
  const j = (m = jitter) => (rnd() - 0.5) * m;
  const segs = 5;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= segs; i++) pts.push([(w * i) / segs + j(1.2), j()]);
  for (let i = 1; i <= segs; i++) pts.push([w + j(), (h * i) / segs + j(1.2)]);
  for (let i = 1; i <= segs; i++) pts.push([w - (w * i) / segs + j(1.2), h + j()]);
  for (let i = 1; i < segs; i++) pts.push([j(), h - (h * i) / segs + j(1.2)]);
  return `M ${pts.map(([x, y]) => `${x},${y}`).join(' L ')} Z`;
}

function jitteredCircle(r: number, seed: number, jitter = 1): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  const r1 = r + j();
  return `M ${-r1},${j()} A ${r1},${r1} 0 1 0 ${r1},${j()} A ${r1},${r1} 0 1 0 ${-r1},${j()} Z`;
}

const WOOD = 'var(--color-gold-dim)';
const CORK = '#c9a876';
const CORK_SPECKLE = '#6b4a28';
const BOARD_INK = 'var(--color-on-gold)';
const PAPER = 'var(--nb-paper)';
const PAPER_INK = 'var(--color-text)';

const PIN_COLOR: Record<Accent, string> = {
  gold: 'var(--color-red)',
  goldSub: 'var(--color-teal)',
  teal: 'var(--color-gold)',
  red: 'var(--color-teal)',
  redSub: 'var(--color-gold)',
  paper: 'var(--color-red)',
  tan: 'var(--color-teal)',
};

function PinMark({ x, y, color, seed, r = 7 }: { x: number; y: number; color: string; seed: number; r?: number }) {
  return (
    <g transform={`translate(${x},${y})`}>
      <path d={jitteredCircle(r, seed, 0.8)} transform="translate(2,2.5)" fill={BOARD_INK} opacity={0.5} />
      <path d={jitteredCircle(r, seed + 1, 0.8)} fill={color} stroke={BOARD_INK} strokeWidth={1.4} />
      <circle cx={-r * 0.3} cy={-r * 0.3} r={Math.max(1.3, r * 0.26)} fill="#ffffff" opacity={0.6} />
    </g>
  );
}

function Corkboard({ w, h }: { w: number; h: number }) {
  const inset = 24;
  const cw = Math.max(0, w - inset * 2);
  const ch = Math.max(0, h - inset * 2);
  const rnd = mulberry32(950);
  const count = Math.min(900, Math.floor((cw * ch) / 150));
  const specks = Array.from({ length: count }, () => ({
    cx: inset + rnd() * cw,
    cy: inset + rnd() * ch,
    r: 0.5 + rnd() * 1.9,
    o: 0.22 + rnd() * 0.42,
    light: rnd() > 0.7,
  }));
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0" aria-hidden>
      <rect x={0} y={0} width={w} height={h} fill={WOOD} />
      <path d={sketchyRectPath(cw, ch, 904, 1.6)} transform={`translate(${inset},${inset})`} fill={CORK} stroke={BOARD_INK} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
      <path d={sketchyRectPath(cw - 4, ch - 4, 905, 1.2)} transform={`translate(${inset + 2},${inset + 2})`} fill="none" stroke="rgba(0,0,0,0.2)" strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
      {specks.map((s, i) => (
        <circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={s.light ? '#e4c79a' : CORK_SPECKLE} opacity={s.o} />
      ))}
    </svg>
  );
}

function LoosePins({ w, h }: { w: number; h: number }) {
  const inset = 24;
  const cw = Math.max(0, w - inset * 2);
  const ch = Math.max(0, h - inset * 2);
  const loose = [
    { fx: 0.93, fy: 0.05, c: 'var(--color-gold)' },
    { fx: 0.06, fy: 0.95, c: 'var(--color-red)' },
    { fx: 0.95, fy: 0.94, c: 'var(--color-teal)' },
  ];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
      {loose.map((p, i) => (
        <PinMark key={`loose-${i}`} x={inset + p.fx * cw} y={inset + p.fy * ch} color={p.c} seed={970 + i * 5} r={7} />
      ))}
    </svg>
  );
}

export function IntroCard({ children }: GuideIntroProps) {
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
  const { w, h } = size;
  return (
    <div ref={ref} className="relative mb-4" style={{ transform: 'rotate(-0.5deg)' }}>
      {w > 0 && h > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
          <path d={paperRect(w, h, 71, 3.2)} transform="translate(5,5)" fill={BOARD_INK} />
          <path d={paperRect(w, h, 71, 3.2)} fill={PAPER} stroke={BOARD_INK} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      )}
      <p className="relative px-4 py-2.5 font-hand text-[15px] leading-snug text-text">{children}</p>
      {w > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
          <PinMark x={w * 0.1} y={5} color="var(--color-teal)" seed={731} r={7} />
          <PinMark x={w * 0.9} y={5} color="var(--color-red)" seed={742} r={7} />
        </svg>
      )}
    </div>
  );
}

export function GuideBoard({ boardRef, collapsed, onExpand, children }: GuideBoardProps) {
  const [boardSize, setBoardSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const measure = () => setBoardSize({ w: el.offsetWidth, h: el.offsetHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [boardRef]);
  return (
    <div
      ref={boardRef}
      onClick={collapsed ? onExpand : undefined}
      className={`relative mb-6 overflow-hidden rounded-md border-2 border-border ${collapsed ? 'cursor-pointer' : ''}`}
      style={{ boxShadow: '6px 6px 0 var(--color-border)' }}
    >
      {boardSize.w > 0 && boardSize.h > 0 && <Corkboard w={boardSize.w} h={boardSize.h} />}

      <div className={`relative px-7 sm:px-8 pt-3.5 ${collapsed ? 'pb-6' : 'pb-8'}`}>{children}</div>

      {boardSize.w > 0 && boardSize.h > 0 && <LoosePins w={boardSize.w} h={boardSize.h} />}
    </div>
  );
}

export function GuideTitle({ collapsed, onToggle, heading, expandLabel, collapseLabel, chevron }: GuideTitleProps) {
  const headingRef = useRef<HTMLButtonElement>(null);
  const [headSize, setHeadSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = headingRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setHeadSize({ w: Math.round(r.width), h: Math.round(r.height) });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
        <div className="flex justify-start -ml-2 sm:-ml-4">
        <button
          ref={headingRef}
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          className="relative inline-flex flex-col items-start gap-1.5 bg-transparent border-0 cursor-pointer text-left px-5 py-3 sm:flex-row sm:items-center sm:gap-3"
        >
          {headSize.w > 0 && headSize.h > 0 && (
            <svg width={headSize.w} height={headSize.h} viewBox={`0 0 ${headSize.w} ${headSize.h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
              <defs>
                <clipPath id="guideTitleClip">
                  <path d={paperRect(headSize.w, headSize.h, 23, 3)} />
                </clipPath>
              </defs>
              <path d={paperRect(headSize.w, headSize.h, 23, 3)} transform="translate(5,5)" fill={BOARD_INK} />
              <path d={paperRect(headSize.w, headSize.h, 23, 3)} fill={PAPER} stroke={BOARD_INK} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" />
              <g clipPath="url(#guideTitleClip)">
                {Array.from({ length: Math.max(0, Math.floor(headSize.w / 6)) }, (_, i) => {
                  const k = i + 1;
                  const major = k % 2 === 0;
                  return <line key={`v${i}`} x1={k * 6} y1={0} x2={k * 6} y2={headSize.h} stroke="var(--nb-rule)" strokeOpacity={major ? 1 : 0.5} strokeWidth={major ? 1 : 0.5} />;
                })}
                {Array.from({ length: Math.max(0, Math.floor(headSize.h / 6)) }, (_, i) => {
                  const k = i + 1;
                  const major = k % 2 === 0;
                  return <line key={`h${i}`} x1={0} y1={k * 6} x2={headSize.w} y2={k * 6} stroke="var(--nb-rule)" strokeOpacity={major ? 1 : 0.5} strokeWidth={major ? 1 : 0.5} />;
                })}
              </g>
              {([[42, -12], [headSize.w - 42, 12]] as const).map(([tx, rot], i) => (
                <g key={i} transform={`translate(${tx},-2) rotate(${rot})`}>
                  <rect x={-30} y={-11} width={60} height={22} rx={2} fill="#ffffff" fillOpacity={0.5} stroke="rgba(0,0,0,0.16)" strokeWidth={1} />
                  <line x1={-30} y1={0} x2={30} y2={0} stroke="rgba(0,0,0,0.08)" strokeWidth={1} />
                </g>
              ))}
            </svg>
          )}
          <span className="relative flex flex-col gap-1 text-text">
            <span className="flex items-center gap-2.5 font-hand font-bold text-[20px] leading-tight">
              <CompassMark />
              <span className="text-balance max-w-[176px] sm:max-w-none">{heading}</span>
            </span>
            <svg viewBox="0 0 220 10" preserveAspectRatio="none" className="h-2 w-[calc(100%+1rem)] overflow-visible" fill="none" stroke="var(--guide-sketch)" strokeWidth={2.4} strokeLinecap="round" aria-hidden>
              <path d="M1,6 C50,2 95,9 145,4 C175,1 205,8 219,5" />
            </svg>
          </span>
          <span className="relative left-2 self-end inline-flex items-center gap-1 text-xs text-text opacity-70 sm:self-auto">
            <span className="grid">
              <span className="col-start-1 row-start-1 invisible" aria-hidden>{collapseLabel}</span>
              <span className="col-start-1 row-start-1 invisible" aria-hidden>{expandLabel}</span>
              <span className="col-start-1 row-start-1">{collapsed ? expandLabel : collapseLabel}</span>
            </span>
            {chevron}
          </span>
        </button>
        </div>
  );
}

const ROPE_DARK = '#6f4a29';
const ROPE_LIGHT = '#c49a5e';

function LabelTag({ seed, children }: { seed: number; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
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
  const { w, h } = size;
  return (
    <span ref={ref} className="relative inline-block px-2.5 py-1 font-hand font-bold text-[14px] leading-tight text-text">
      {w > 0 && h > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
          <path d={paperRect(w, h, seed, 2.2)} transform="translate(3,3)" fill={BOARD_INK} opacity={0.85} />
          <path d={paperRect(w, h, seed, 2.2)} fill={PAPER} stroke={BOARD_INK} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      )}
      <span className="relative">{children}</span>
    </span>
  );
}

export function RopedFrame({ seed, label, children }: GuideFrameProps) {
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

  const { w, h } = size;
  const p = 12;
  const bowOut = 4;
  const corners: Array<[number, number, string]> = [
    [p, p, 'var(--color-red)'],
    [w - p, p, 'var(--color-gold)'],
    [w - p, h - p, 'var(--color-teal)'],
    [p, h - p, 'var(--color-gold)'],
  ];
  const rope =
    `M ${p},${p} ` +
    `Q ${w / 2},${p - bowOut} ${w - p},${p} ` +
    `Q ${w - p + bowOut},${h / 2} ${w - p},${h - p} ` +
    `Q ${w / 2},${h - p + bowOut} ${p},${h - p} ` +
    `Q ${p - bowOut},${h / 2} ${p},${p} Z`;
  const bowRnd = mulberry32(seed + 900);
  let bowSide = (['top', 'right', 'bottom', 'left'] as const)[seed % 4];
  if (bowSide === 'left') bowSide = 'bottom';
  const bf =
    bowSide === 'right'
      ? 0.12 + bowRnd() * 0.16
      : 0.3 + bowRnd() * 0.4;
  const bowSeg: Record<'top' | 'right' | 'bottom' | 'left', [[number, number], [number, number], [number, number]]> = {
    top: [[p, p], [w / 2, p - bowOut], [w - p, p]],
    right: [[w - p, p], [w - p + bowOut, h / 2], [w - p, h - p]],
    bottom: [[w - p, h - p], [w / 2, h - p + bowOut], [p, h - p]],
    left: [[p, h - p], [p - bowOut, h / 2], [p, p]],
  };
  const [B0, BC, B2] = bowSeg[bowSide];
  const bowX = (1 - bf) ** 2 * B0[0] + 2 * (1 - bf) * bf * BC[0] + bf ** 2 * B2[0];
  const bowY = (1 - bf) ** 2 * B0[1] + 2 * (1 - bf) * bf * BC[1] + bf ** 2 * B2[1];
  const bowRot = (bowRnd() - 0.5) * 44;

  return (
    <div ref={ref} className="relative px-6 pt-9 pb-6">
      <div className="relative">{children}</div>
      {w > 0 && h > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
          <path d={rope} fill="none" stroke={ROPE_DARK} strokeWidth={5} strokeLinejoin="round" strokeLinecap="round" />
          <path d={rope} fill="none" stroke={ROPE_LIGHT} strokeWidth={4} strokeDasharray="2 3.5" strokeLinecap="round" opacity={0.85} />
          <g transform={`translate(${bowX},${bowY}) rotate(${bowRot})`}>
            <path d="M0,0 C -11,-9 -18,-1 -11,4 C -6,7 -2,3 0,0 Z" fill="none" stroke={ROPE_DARK} strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" />
            <path d="M0,0 C 11,-9 18,-1 11,4 C 6,7 2,3 0,0 Z" fill="none" stroke={ROPE_DARK} strokeWidth={2.6} strokeLinejoin="round" strokeLinecap="round" />
            <path d="M-1,1 C -4,8 -6,11 -10,14" fill="none" stroke={ROPE_DARK} strokeWidth={2.4} strokeLinecap="round" />
            <path d="M1,1 C 4,8 6,12 9,15" fill="none" stroke={ROPE_DARK} strokeWidth={2.4} strokeLinecap="round" />
            <circle cx={0} cy={0} r={2.6} fill={ROPE_DARK} />
          </g>
          {corners.map(([cx, cy, color], i) => (i === 0 ? null : <PinMark key={i} x={cx} y={cy} color={color} seed={seed + 300 + i * 4} r={7} />))}
        </svg>
      )}
      <div className="absolute left-2.5 top-2 z-10" style={{ transform: 'rotate(5deg)', transformOrigin: 'top left' }}>
        <LabelTag seed={seed + 500}>{label}</LabelTag>
      </div>
      {w > 0 && h > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 z-20 overflow-visible" aria-hidden>
          <PinMark x={p} y={p} color={corners[0][2]} seed={seed + 300} r={7} />
        </svg>
      )}
    </div>
  );
}

export function Node({ accent, step, title, body, sub: isSub, attached, attachedStacked, bridge, emphasis, disabled, onClick }: GuideNoteProps) {
  const ref = useRef<HTMLButtonElement>(null);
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

  const { w, h } = size;
  const seed = step.charCodeAt(0) * 17 + step.length * 5 + step.charCodeAt(step.length - 1);
  const last = step[step.length - 1];
  const tilt = disabled
    ? 0
    : isSub
      ? seed % 2
        ? 0.9
        : -0.9
      : last === 'a'
        ? -1.3
        : last === 'b'
          ? 1.3
          : Number(last) % 2
            ? -1.1
            : 1.1;
  const fill = disabled ? 'var(--color-surface)' : NOTE_FILL[accent];
  const reserve = attachedStacked ? STACK_RESERVE : ATTACH_RESERVE;
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{ transform: `rotate(${tilt}deg)` }}
      className={`group relative block h-full w-full text-left transition ${disabled ? 'cursor-not-allowed' : 'cursor-pointer hover:brightness-110'}`}
    >
      <NotePaper w={w} h={h} seed={seed} fill={fill} disabled={disabled} />
      <div
        className={`relative ${
          attached || attachedStacked
            ? emphasis
              ? `px-4 pt-3.5 ${reserve}`
              : isSub
                ? `px-3 pt-2.5 ${reserve}`
                : `px-3.5 pt-3 ${reserve}`
            : emphasis
              ? 'px-4 py-3.5'
              : isSub
                ? 'px-3 py-2.5'
                : 'px-3.5 py-3'
        } ${disabled ? 'text-text opacity-60' : NOTE_TEXT[accent]}`}
      >
        <span className="flex items-center gap-2">
          {!isSub && <span className="shrink-0 font-mono font-semibold text-[11px] uppercase tracking-wide opacity-70">{step}</span>}
          <span className={`font-display font-bold leading-snug text-balance ${emphasis ? 'text-[16px]' : isSub ? 'text-[13px]' : 'text-[14px]'}`}>{title}</span>
        </span>
        <span className="mt-1 block text-[12px] leading-snug text-pretty opacity-90">{body}</span>
      </div>
      {w > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
          {(bridge || w > 320 ? [0.16, 0.84] : [0.5]).map((fx, i) => (
            <PinMark key={i} x={w * fx} y={5} color={disabled ? 'var(--color-gold-dim)' : PIN_COLOR[accent]} seed={seed + i * 9} r={7} />
          ))}
        </svg>
      )}
    </button>
  );
}

function NotePaper({ w, h, seed, fill, disabled = false }: { w: number; h: number; seed: number; fill: string; disabled?: boolean }) {
  if (!(w > 0 && h > 0)) return null;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
      <path d={paperRect(w, h, seed + 4, 3.4)} transform="translate(5,5)" fill={BOARD_INK} opacity={disabled ? 0.4 : 0.92} />
      <path d={paperRect(w, h, seed + 3, 3.4)} transform="translate(0.8,0.6)" fill="none" stroke={BOARD_INK} strokeWidth={1.3} opacity={0.28} strokeLinejoin="round" strokeLinecap="round" />
      <path d={paperRect(w, h, seed + 4, 3.4)} fill={fill} stroke={BOARD_INK} strokeWidth={1.9} strokeLinejoin="round" strokeLinecap="round" opacity={disabled ? 0.6 : 1} />
    </svg>
  );
}

export function LearnNote({ seed, tilt, title, mark, href, children }: GuideLearnNoteProps) {
  const ref = useRef<HTMLElement | null>(null);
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
  const { w, h } = size;
  const fill = NOTE_FILL.paper;
  const inner = (
    <>
      <NotePaper w={w} h={h} seed={seed} fill={fill} />
      <div className={`relative px-3.5 py-3 ${NOTE_TEXT.paper}`}>
        {(title || mark) && (
          <div className="mb-1 flex items-center gap-3">
            <span className="min-w-0 flex-1 font-display font-bold text-[14px] leading-snug text-balance">{title}</span>
            {mark && <NoteMark name={mark} fill={fill} size={40} className="shrink-0" />}
          </div>
        )}
        {children}
      </div>
      {w > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
          {(w > 320 ? [0.16, 0.84] : [0.5]).map((fx, i) => (
            <PinMark key={i} x={w * fx} y={5} color={PIN_COLOR.paper} seed={seed + i * 9} r={7} />
          ))}
        </svg>
      )}
    </>
  );
  const style = { transform: `rotate(${tilt}deg)` };
  return href ? (
    <a
      ref={(el) => {
        ref.current = el;
      }}
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      style={style}
      className="group relative block h-full w-full text-left transition hover:brightness-110"
    >
      {inner}
    </a>
  ) : (
    <div
      ref={(el) => {
        ref.current = el;
      }}
      style={style}
      className="relative block h-full w-full"
    >
      {inner}
    </div>
  );
}

export function Flow({ caption }: GuideFlowProps) {
  const hasCap = !!caption;
  const tagW = hasCap ? Math.max(88, Math.min(200, caption.length * 8 + 24)) : 56;
  const tagH = hasCap ? 54 : 46;
  const seed = hasCap ? caption.length * 7 + caption.charCodeAt(0) : 313;
  const cx = tagW / 2;
  const tip = hasCap ? 30 : tagH - 12;
  return (
    <div className="flex justify-center py-2" aria-hidden>
      <div className="relative" style={{ width: tagW, height: tagH }}>
        <svg width={tagW} height={tagH} viewBox={`0 0 ${tagW} ${tagH}`} className="absolute inset-0 overflow-visible">
          <path d={paperRect(tagW, tagH, seed, 2)} transform="translate(4,4)" fill={BOARD_INK} opacity={0.9} />
          <path d={paperRect(tagW, tagH, seed, 2)} fill={PAPER} stroke={BOARD_INK} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
          <g fill="none" stroke="var(--guide-sketch)" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d={`M${cx},12 C${cx - 3},17 ${cx + 3},21 ${cx},${tip}`} />
            <path d={`M${cx},${tip} L${cx - 6},${tip - 7} M${cx},${tip} L${cx + 6},${tip - 7}`} />
          </g>
          {hasCap && (
            <text x={cx} y={tagH - 7} textAnchor="middle" fontFamily="var(--font-hand)" fontWeight={700} fontSize={12} fill={PAPER_INK}>
              {caption}
            </text>
          )}
          <PinMark x={cx} y={5} color="var(--color-red)" seed={seed + 40} r={7} />
        </svg>
      </div>
    </div>
  );
}

