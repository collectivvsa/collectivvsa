// The coverage card drawn as a building made of floors and window panes.
import type { ReactNode } from 'react';
import type { CoverageBuildingKind } from '../../../api/noShortcuts';
import type { CoverageBuildingProps, CoverageFloor, PaneState, PaneSwatchProps } from '../../art';
import { mulberry32, sketchyRect } from './sketch';

const INK = 'var(--color-border)';
const f1 = (n: number) => Math.round(n * 10) / 10;

const B = { W: 300, FH: 44, LOBBY: 42, TOP: 112, GAP: 40, SIDE: 22 };
const TOOTH = { n: 4, h: 24 };
const STACK = { from: 0.3, to: 0.62, height: 46, taper: 2.5 };
const SETBACK = { w: 0.5, h: 24 };
const PANES = 5;
const PANE_GAP: Record<CoverageBuildingKind, number> = { factory: 6, office: 4 };
const PLAQUE_W: Record<CoverageBuildingKind, number> = { factory: 140, office: 132 };
const ONE_BUILDING_MAX = 6;
const MAX_SCALE = 1.15;

function sketchyPoly(points: Array<[number, number]>, seed: number, j = 1.6): string {
  const rnd = mulberry32(seed);
  return 'M ' + points.map(([x, y]) => `${f1(x + (rnd() - 0.5) * j)},${f1(y + (rnd() - 0.5) * j)}`).join(' L ') + ' Z';
}

function Block({
  x,
  y,
  w,
  h,
  seed,
  fill,
  shadow = 2.5,
  stroke = 1.8,
  jitter = 2,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  seed: number;
  fill: string;
  shadow?: number;
  stroke?: number;
  jitter?: number;
}) {
  return (
    <g transform={`translate(${f1(x)},${f1(y)})`}>
      {shadow > 0 && <path d={sketchyRect(w, h, seed + 1, jitter + 0.4)} transform={`translate(${shadow},${shadow})`} fill={INK} />}
      <path d={sketchyRect(w, h, seed, jitter)} fill={fill} stroke={INK} strokeWidth={stroke} strokeLinejoin="round" strokeLinecap="round" />
    </g>
  );
}

function Shell({ points, seed, fill }: { points: Array<[number, number]>; seed: number; fill: string }) {
  const shadow = 3.5;
  return (
    <>
      <path d={sketchyPoly(points.map(([x, y]) => [x + shadow, y + shadow]), seed + 1, 2)} fill={INK} />
      <path d={sketchyPoly(points, seed)} fill={fill} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
    </>
  );
}

function Pencil({ x1, y1, x2, y2, seed, width = 1.3, opacity = 0.6, j = 1.4 }: { x1: number; y1: number; x2: number; y2: number; seed: number; width?: number; opacity?: number; j?: number }) {
  const rnd = mulberry32(seed);
  const mx = (x1 + x2) / 2 + (rnd() - 0.5) * j;
  const my = (y1 + y2) / 2 + (rnd() - 0.5) * j;
  const d = `M ${f1(x1 + (rnd() - 0.5) * j)},${f1(y1 + (rnd() - 0.5) * j)} Q ${f1(mx)},${f1(my)} ${f1(x2 + (rnd() - 0.5) * j)},${f1(y2 + (rnd() - 0.5) * j)}`;
  return <path d={d} stroke={INK} strokeWidth={width} opacity={opacity} fill="none" strokeLinecap="round" />;
}

function Pane({ x, y, w, h, state, seed, part = 0 }: { x: number; y: number; w: number; h: number; state: PaneState; seed: number; part?: number }) {
  const fill = state === 'lit' ? 'var(--color-gold)' : state === 'dark' ? 'var(--mark-unlit)' : 'var(--mark-glass)';
  const fh = (h - 2) * part;
  return (
    <g data-pane={state} data-part={part > 0 ? f1(part) : undefined}>
      <Block x={x} y={y} w={w} h={h} seed={seed} fill={fill} shadow={0} stroke={1.4} jitter={1.1} />
      {part > 0 && <path d={sketchyRect(w - 2.6, fh, seed + 5, 0.6)} transform={`translate(${f1(x + 1.3)},${f1(y + h - 1.2 - fh)})`} fill="var(--color-gold)" />}
      <Pencil x1={x + w / 2} y1={y + 2} x2={x + w / 2} y2={y + h - 2} seed={seed + 3} width={1} opacity={0.5} j={0.6} />
      <Pencil x1={x + 2} y1={y + h * 0.45} x2={x + w - 2} y2={y + h * 0.45} seed={seed + 4} width={1} opacity={0.5} j={0.6} />
    </g>
  );
}

export function PaneSwatch({ state, seed }: PaneSwatchProps) {
  return (
    <svg viewBox="-2 -2 17 19" className="h-[15px] w-[13px] shrink-0 overflow-visible" aria-hidden="true">
      <Pane x={0} y={0} w={13} h={15} state={state} seed={seed} />
    </svg>
  );
}

export function paneStates(share: number | null, panes = PANES): Array<{ state: PaneState; part: number }> {
  const lit = share === null ? null : Math.min(panes, share * panes);
  return Array.from({ length: panes }, (_, i) => {
    if (lit === null) return { state: 'glass' as const, part: 0 };
    const filled = Math.max(0, Math.min(1, lit - i));
    return filled >= 1 ? { state: 'lit' as const, part: 0 } : { state: 'dark' as const, part: filled > 0 ? filled : 0 };
  });
}

function fitted(text: string, maxW: number, size: number): string {
  const max = Math.floor(maxW / (size * 0.52));
  return text.length > max ? text.slice(0, Math.max(1, max - 1)).trimEnd() + '…' : text;
}

function Plaque({ x, y, w, h, floor, seed }: { x: number; y: number; w: number; h: number; floor: CoverageFloor; seed: number }) {
  const size = 12.5;
  const small = size * 0.84;
  const ink = floor.mine ? 'var(--color-on-gold)' : 'var(--color-text)';
  return (
    <g data-plaque={floor.id} data-mine={floor.mine || undefined}>
      <Block x={x} y={y} w={w} h={h} seed={seed} fill={floor.mine ? 'var(--color-gold)' : 'var(--color-surface)'} shadow={0} stroke={floor.mine ? 1.6 : 1.2} jitter={1.3} />
      <text x={f1(x + 7)} y={f1(y + size + 2)} className="font-hand" fontWeight={700} fontSize={size} fill={ink}>
        {fitted(floor.name, w - 12, size)}
      </text>
      <text x={f1(x + 7)} y={f1(y + size * 2 + 4)} className="font-hand" fontSize={f1(small)} fill={floor.mine ? 'var(--color-on-gold)' : 'var(--color-muted)'} opacity={floor.mine ? 0.8 : undefined}>
        {fitted(floor.countLine, w - 12, small * 0.96)}
      </text>
    </g>
  );
}

function Smoke({ x, y, seed }: { x: number; y: number; seed: number }) {
  const rnd = mulberry32(seed);
  const lobes = ([[0, 0, 7.5], [-10, -9, 9.5], [-24, -14, 10.5]] as const).map(([dx, dy, r]) => [x + dx + (rnd() - 0.5) * 1.5, y + dy + (rnd() - 0.5) * 1.5, r] as const);
  return (
    <g>
      {lobes.map(([cx, cy, r], i) => (
        <circle key={`s${i}`} cx={f1(cx)} cy={f1(cy)} r={r} fill="none" stroke={INK} strokeWidth={2.6} />
      ))}
      {lobes.map(([cx, cy, r], i) => (
        <circle key={`f${i}`} cx={f1(cx)} cy={f1(cy)} r={r} fill="var(--mark-pale)" />
      ))}
    </g>
  );
}

function Ground({ x, y, w, seed }: { x: number; y: number; w: number; seed: number }) {
  return (
    <>
      <Block x={x} y={y} w={w} h={12} seed={seed} fill="var(--color-surface)" shadow={3} stroke={2} jitter={2.2} />
      {[0.35, 0.7].map((fr, i) => (
        <Pencil key={i} x1={x + 10} y1={y + 12 * fr} x2={x + w - 10} y2={y + 12 * fr + 1} seed={seed + 40 + i} width={1} opacity={0.4} j={2} />
      ))}
    </>
  );
}

function factoryOutline(x0: number, base: number, bottom: number, chimney: boolean) {
  const tw = B.W / TOOTH.n;
  const top = base - TOOTH.h;
  const pts: Array<[number, number]> = [[x0, bottom], [x0, top]];
  for (let i = 0; i < TOOTH.n - 1; i++) pts.push([x0 + (i + 1) * tw, base], [x0 + (i + 1) * tw, top]);
  const lx = x0 + (TOOTH.n - 1) * tw;
  const slopeAt = (x: number) => top + (TOOTH.h * (x - lx)) / tw;
  const c1 = lx + STACK.from * tw;
  const c2 = lx + STACK.to * tw;
  const ctop = top - STACK.height;
  if (chimney) pts.push([c1, slopeAt(c1)], [c1 + STACK.taper, ctop], [c2 - STACK.taper, ctop], [c2, slopeAt(c2)]);
  pts.push([x0 + B.W, base], [x0 + B.W, bottom]);
  return { pts, smokeAt: [(c1 + c2) / 2 - 2, ctop - 9] as const };
}

function officeOutline(x0: number, base: number, bottom: number) {
  const s1 = x0 + (B.W * (1 - SETBACK.w)) / 2;
  const s2 = s1 + B.W * SETBACK.w;
  const top = base - SETBACK.h;
  const pts: Array<[number, number]> = [[x0, bottom], [x0, base], [s1, base], [s1, top], [s2, top], [s2, base], [x0 + B.W, base], [x0 + B.W, bottom]];
  return { pts, s1, s2, top };
}

function Building({
  x0,
  floors,
  floorsTall,
  seed,
  kind,
  chimney,
  unchosen,
}: {
  x0: number;
  floors: CoverageFloor[];
  floorsTall: number;
  seed: number;
  kind: CoverageBuildingKind;
  chimney: boolean;
  unchosen: string | null;
}) {
  const { W, FH, LOBBY, TOP } = B;
  const office = kind === 'office';
  const base = TOP + (floorsTall - floors.length) * FH;
  const bottom = base + floors.length * FH + LOBBY;
  const ly = base + floors.length * FH;
  const parts: ReactNode[] = [];

  if (office) {
    const o = officeOutline(x0, base, bottom);
    const mx = (o.s1 + o.s2) / 2 + 30;
    parts.push(
      <Pencil key="mast" x1={mx} y1={o.top + 1} x2={mx} y2={o.top - 26} seed={seed + 320} width={1.8} opacity={1} j={0.4} />,
      <circle key="light" cx={f1(mx)} cy={f1(o.top - 28)} r={3.2} fill="var(--color-red)" stroke={INK} strokeWidth={1.1} />,
      <Shell key="shell" points={o.pts} seed={seed} fill="var(--mark-recessed)" />,
    );
    const roofPaneW = (o.s2 - o.s1 - 24 - 4 * 6) / 5;
    for (let i = 0; i < 5; i++) parts.push(<Pane key={`roof${i}`} x={o.s1 + 12 + i * (roofPaneW + 6)} y={o.top + 6} w={roofPaneW} h={11} state="glass" seed={seed + 340 + i * 7} />);
  } else {
    const f = factoryOutline(x0, base, bottom, chimney);
    parts.push(<Shell key="shell" points={f.pts} seed={seed} fill="var(--mark-neutral)" />);
    if (chimney) parts.push(<Smoke key="smoke" x={f.smokeAt[0]} y={f.smokeAt[1]} seed={seed + 300} />);
  }

  floors.forEach((floor, i) => {
    const y = base + i * FH;
    if (i > 0) parts.push(<Pencil key={`course${i}`} x1={x0 + 3} y1={y} x2={x0 + W - 3} y2={y} seed={seed + 500 + i} width={1.6} opacity={0.75} />);
    const pw = PLAQUE_W[kind];
    parts.push(<Plaque key={`plaque${floor.id}`} x={x0 + 10} y={y + 7} w={pw} h={FH - 14} floor={floor} seed={seed + 600 + i * 13} />);
    const gap = PANE_GAP[kind];
    const gx = x0 + 10 + pw + 10;
    const paneW = (x0 + W - 10 - gx - gap * (PANES - 1)) / PANES;
    paneStates(floor.share).forEach(({ state, part }, p) => {
      parts.push(<Pane key={`pane${floor.id}-${p}`} x={gx + p * (paneW + gap)} y={y + 8} w={paneW} h={FH - 16} state={state} part={part} seed={seed + 700 + i * 31 + p * 7} />);
    });
  });

  parts.push(<Pencil key="lobby" x1={x0 + 3} y1={ly} x2={x0 + W - 3} y2={ly} seed={seed + 900} width={1.6} opacity={0.75} />);
  parts.push(
    <Block key="door" x={x0 + W / 2 - 15} y={ly + 8} w={30} h={LOBBY - 8} seed={seed + 910} fill={office ? 'var(--mark-glass)' : 'var(--color-gold-dim)'} shadow={0} stroke={1.6} />,
    <circle key="handle" cx={x0 + W / 2 + 8} cy={ly + LOBBY / 2 + 6} r={1.8} fill={INK} />,
  );
  if (unchosen) {
    parts.push(
      <g key="unchosen" data-unchosen>
        <Block x={x0 + 12} y={ly + 9} w={118} h={22} seed={seed + 920} fill="var(--color-surface)" shadow={0} stroke={1.2} jitter={1.2} />
        <text x={x0 + 19} y={ly + 24} className="font-hand" fontSize={10.5} fill="var(--color-muted)">
          {fitted(unchosen, 106, 10.5 * 0.96)}
        </text>
      </g>,
    );
  }
  return <g data-building={kind}>{parts}</g>;
}

export function CoverageBuilding({ floors, kind, unchosen, wide }: CoverageBuildingProps) {
  const { W, FH, LOBBY, TOP, GAP, SIDE } = B;
  const cols = wide && floors.length > ONE_BUILDING_MAX ? 2 : 1;
  const per = Math.ceil(floors.length / cols);
  const groups = Array.from({ length: cols }, (_, c) => floors.slice(c * per, (c + 1) * per));
  const tall = Math.max(...groups.map((g) => g.length));
  const VW = SIDE * 2 + cols * W + (cols - 1) * GAP;
  const groundY = TOP + tall * FH + LOBBY;
  const roofRise = kind === 'office' ? SETBACK.h + 34 : TOOTH.h + STACK.height + 40;
  const leftRise = kind === 'office' ? SETBACK.h + 34 : TOOTH.h + 8;
  const y0 = Math.min(TOP + (tall - groups[cols - 1]!.length) * FH - roofRise, TOP + (tall - groups[0]!.length) * FH - leftRise) - 4;
  return (
    <svg
      viewBox={`0 ${f1(y0)} ${VW} ${f1(groundY + 20 - y0)}`}
      className="mx-auto block h-auto w-full overflow-visible"
      style={{ maxWidth: `${Math.round(VW * MAX_SCALE)}px` }}
      aria-hidden="true"
      data-testid="coverage-building"
      data-tutorial="coverage-building"
    >
      {groups.map((g, c) => (
        <Building
          key={c}
          x0={SIDE + c * (W + GAP)}
          floors={g}
          floorsTall={tall}
          seed={1000 + c * 977}
          kind={kind}
          chimney={c === cols - 1}
          unchosen={c === 0 ? unchosen : null}
        />
      ))}
      <Ground x={6} y={groundY} w={VW - 12} seed={4242} />
    </svg>
  );
}
