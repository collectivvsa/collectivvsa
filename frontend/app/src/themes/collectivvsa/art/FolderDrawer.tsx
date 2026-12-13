// The Data tab's sections drawn as folders in a file box, each folder a tab, with the plate that opens
// the view by encryption key.
import { useRef, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { FolderDrawerProps } from '../../art';
import { tabId, tabPanelId } from '../../../components/ui/tabIds';
import { SKETCH_ACCENTS as PALETTE } from '../../../theme/accents';
import { SHELF_WIDE, shelfRowSizes, type ShelfGrid } from '../../../features/data/shelfGrid';
import { mulberry32, sketchyFolder, sketchyRect } from './folderSketch';

function jitteredU(w: number, h: number, r: number, seed: number, jitter = 1.4): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  return (
    `M ${0 + j()},${0 + j()} L ${0 + j()},${h - r + j()} Q ${0 + j()},${h + j()} ${r + j()},${h + j()} ` +
    `L ${w - r + j()},${h + j()} Q ${w + j()},${h + j()} ${w + j()},${h - r + j()} L ${w + j()},${0 + j()} Z`
  );
}

function jitteredCircle(r: number, seed: number, jitter = 1): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  const r1 = r + j();
  return `M ${-r1},${j()} A ${r1},${r1} 0 1 0 ${r1},${j()} A ${r1},${r1} 0 1 0 ${-r1},${j()} Z`;
}

function jitteredWedge(topHalfW: number, bottomHalfW: number, len: number, seed: number, jitter = 1): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  return (
    `M ${-topHalfW + j()},${j()} L ${topHalfW + j()},${j()} ` +
    `L ${bottomHalfW + j()},${len + j()} L ${-bottomHalfW + j()},${len + j()} Z`
  );
}

const AVG_CHAR = 0.64;

function layoutTabText(name: string, maxTabW: number, font: number, padding = 5): { lines: string[]; tabW: number } {
  const avg = font * AVG_CHAR;
  const maxText = maxTabW - padding;
  if (name.length * avg <= maxText) {
    return { lines: [name], tabW: Math.min(maxTabW, Math.max(28, name.length * avg + padding)) };
  }
  const words = name.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (test.length * avg > maxText && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return { lines, tabW: maxTabW };
}

function hashSeed(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function paletteSequence(total: number, shelf: ShelfGrid): number[] {
  const sizes = shelfRowSizes(total, shelf);
  const grid: number[][] = [];
  const out = new Array<number>(total);
  let gi = 0;
  for (let r = 0; r < sizes.length; r++) {
    const size = sizes[r];
    grid[r] = [];
    for (let c = 0; c < size; c++) {
      const left = c > 0 ? grid[r][c - 1] : -1;
      const above = r > 0 && c < grid[r - 1].length ? grid[r - 1][c] : -1;
      const aboveLeft = r > 0 && c > 0 && c - 1 < grid[r - 1].length ? grid[r - 1][c - 1] : -1;
      const aboveRight = r > 0 && c + 1 < grid[r - 1].length ? grid[r - 1][c + 1] : -1;
      const start = Math.floor(mulberry32(hashSeed(gi))() * PALETTE.length);
      let chosen = start;
      for (let k = 0; k < PALETTE.length; k++) {
        const cand = (start + k) % PALETTE.length;
        if (cand !== left && cand !== above && cand !== aboveLeft && cand !== aboveRight) {
          chosen = cand;
          break;
        }
      }
      grid[r][c] = chosen;
      out[gi] = chosen;
      gi++;
    }
  }
  return out;
}

export function folderColor(index: number, total: number, shelf: ShelfGrid = SHELF_WIDE): string {
  return PALETTE[paletteSequence(total, shelf)[index] ?? 0];
}
const HVAR = [0, 10, -8, 12, -4, 6, -6, 9, -10, 4];
const TABFRACS = [0.06, 0.08, 0.1, 0.12, 0.14, 0.09, 0.07, 0.11, 0.13, 0.05];
const ROTS = [-2, 1, -1, 2, -1.5, 1.5, -2.5, 2.5, -1, 1];

const BOX_FRONT_X = 14;
const BOX_H = 84;
const PLATE_COLOR = '#9aa0a6';
const BOX_DEPTH = 22;
const TAB_CAP = 132;
const REF_FONT = 11;

function greedyLines(title: string, maxText: number, font: number): number {
  const avg = font * AVG_CHAR;
  if (title.length * avg <= maxText) return 1;
  let lines = 1;
  let current = '';
  for (const word of title.split(' ')) {
    const test = current ? `${current} ${word}` : word;
    if (test.length * avg > maxText && current) {
      lines++;
      current = word;
    } else {
      current = test;
    }
  }
  return lines;
}

function baseWidth(title: string): number {
  const longestWord = Math.max(...title.split(' ').map((w) => w.length)) * REF_FONT * AVG_CHAR;
  let tab = Math.max(48, Math.ceil(longestWord + 10));
  while (tab < TAB_CAP && greedyLines(title, tab - 5, REF_FONT) > 2) tab += 3;
  tab = Math.min(TAB_CAP, tab);
  return Math.round(Math.max(68, tab / 0.8 + 6));
}
const TAB_VPAD = 8;
const TAB_CLEAR = 3;
const CLEARANCE = 7;
const SHADOW_OFF = 9;
const FONT_MAX = REF_FONT;
const FONT_MIN = 7;

interface Folder {
  key: string;
  title: string;
  w: number;
  h: number;
  tabXFrac: number;
  color: string;
  rot: number;
}

function maxTabWidth(f: Folder): number {
  return Math.min(f.w - f.w * f.tabXFrac - 4, f.w * 0.8, TAB_CAP);
}

function measure(f: Folder, font: number) {
  const tabX = f.w * f.tabXFrac;
  const { lines, tabW } = layoutTabText(f.title, maxTabWidth(f), font);
  const tabH = Math.max(26, lines.length * font * 1.15 + TAB_VPAD);
  return { tabX, tabW, tabH, lines };
}

function peekHeight(f: Folder, boost: number, minH: number, font: number): number {
  return measure(f, font).tabH + 12 + (f.h - minH) * 0.4 + boost;
}

function layoutRow(row: Folder[], startX: number, gap: number, font: number): { items: Array<{ f: Folder; x: number }>; rightEdge: number } {
  let x = startX;
  let rightEdge = startX;
  const items = row.map((f) => {
    const pos = x;
    rightEdge = Math.max(rightEdge, pos + f.w);
    const { tabX, tabW } = measure(f, font);
    x += Math.max(tabX + tabW + TAB_CLEAR, f.w * 0.35) + gap;
    return { f, x: pos };
  });
  return { items, rightEdge };
}

const rowRight = (row: Folder[], startX: number, gap: number, font: number) => layoutRow(row, startX, gap, font).rightEdge;

function stretchRow(row: Folder[], startX: number, gap: number, targetEndX: number, font: number): Folder[] {
  if (rowRight(row, startX, gap, font) >= targetEndX) return row;
  let lo = 1;
  let hi = 30;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const scaled = row.map((f) => ({ ...f, w: f.w * mid }));
    if (rowRight(scaled, startX, gap, font) < targetEndX) lo = mid;
    else hi = mid;
  }
  const s = (lo + hi) / 2;
  return row.map((f) => ({ ...f, w: f.w * s }));
}

const rowMaxPeek = (row: Folder[], boost: number, minH: number, font: number) => Math.max(...row.map((f) => peekHeight(f, boost, minH, font)));
const rowBaseline = (row: Folder[], minH: number) => Math.min(...row.map((f) => 12 + (f.h - minH) * 0.4));

interface Placed {
  f: Folder;
  x: number;
  peekAbove: number;
  renderH: number;
  seed: number;
}

interface Layout {
  placed: Placed[];
  boxW: number;
  boxTopY: number;
  viewW: number;
  viewH: number;
}

function computeLayout(tabs: [string, string][], font: number, shelf: ShelfGrid): Layout {
  const n = tabs.length;
  const sizes = shelfRowSizes(n, shelf);
  const rowCount = sizes.length;
  const startX = BOX_FRONT_X + 16;
  const gapFor = (r: number) => Math.max(3, 12 - r * 3);
  const seedFor = (r: number) => 400 + r * 200;

  let gi = 0;
  let rows: Folder[][] = [];
  for (let r = 0; r < rowCount; r++) {
    const size = sizes[r];
    const baseH = 150 - r * 13;
    const arr: Folder[] = [];
    for (let k = 0; k < size; k++) {
      const [key, title] = tabs[gi];
      arr.push({
        key,
        title,
        w: baseWidth(title),
        h: baseH + HVAR[gi % HVAR.length],
        tabXFrac: TABFRACS[gi % TABFRACS.length],
        color: folderColor(gi, n, shelf),
        rot: ROTS[gi % ROTS.length],
      });
      gi++;
    }
    rows.push(arr);
  }

  const targetEndX = Math.max(...rows.map((row, r) => rowRight(row, startX, gapFor(r), font)));
  rows = rows.map((row, r) => stretchRow(row, startX, gapFor(r), targetEndX, font));

  const minH = Math.min(...rows.flat().map((f) => f.h));

  const boosts = new Array<number>(rowCount);
  boosts[rowCount - 1] = 0;
  let exposedTop = rowMaxPeek(rows[rowCount - 1], 0, minH, font);
  for (let r = rowCount - 2; r >= 0; r--) {
    boosts[r] = Math.max(0, exposedTop + CLEARANCE - rowBaseline(rows[r], minH));
    exposedTop = Math.max(exposedTop, rowMaxPeek(rows[r], boosts[r], minH, font));
  }

  const neededSpan = Math.max(...rows.map((row, r) => rowRight(row, startX, gapFor(r), font))) - BOX_FRONT_X + 8;
  const boxW = Math.max(60, neededSpan - BOX_DEPTH);
  const neededTop = Math.max(...rows.map((row, r) => rowMaxPeek(row, boosts[r], minH, font))) + 14;
  const boxTopY = Math.max(40, neededTop);

  const placed: Placed[] = [];
  rows.forEach((row, r) => {
    const { items } = layoutRow(row, startX, gapFor(r), font);
    items.forEach((item, i) => {
      const peekAbove = peekHeight(item.f, boosts[r], minH, font);
      placed.push({ f: item.f, x: item.x, peekAbove, renderH: peekAbove + BOX_H - 10, seed: seedFor(r) + i * 23 });
    });
  });

  return { placed, boxW, boxTopY, viewW: BOX_FRONT_X + boxW + BOX_DEPTH + 16, viewH: boxTopY + BOX_H + 12 };
}

function anyOverflow(placed: Placed[], font: number): boolean {
  const maxText = (f: Folder) => maxTabWidth(f) - 5;
  return placed.some((p) => p.f.title.split(' ').some((w) => w.length * font * AVG_CHAR > maxText(p.f)));
}

export function FolderDrawer({ tab, onChange, tabs, 'aria-label': ariaLabel, onKeyholeClick, keyholeLabel, keyholeActive = false, shelf = SHELF_WIDE }: FolderDrawerProps) {
  const refs = useRef<Record<string, SVGGElement | null>>({});

  const pairs = tabs as [string, string][];
  let font = FONT_MAX;
  let layout = computeLayout(pairs, font, shelf);
  while (font > FONT_MIN && anyOverflow(layout.placed, font)) {
    font -= 1;
    layout = computeLayout(pairs, font, shelf);
  }
  const { placed, boxW, boxTopY, viewW, viewH } = layout;
  const lineH = font * 1.15;

  function focusAndSelect(key: string) {
    onChange(key);
    refs.current[key]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<SVGGElement>, index: number) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onChange(tabs[index][0]);
      return;
    }
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next !== null) {
      event.preventDefault();
      focusAndSelect(tabs[next][0]);
    }
  }

  return (
    <div className="mb-4 w-full">
      <svg viewBox={`0 0 ${viewW} ${viewH}`} className="h-auto w-full overflow-visible" role="tablist" aria-label={ariaLabel}>
        <path
          d={
            `M ${BOX_FRONT_X + SHADOW_OFF},${boxTopY + SHADOW_OFF} ` +
            `L ${BOX_FRONT_X + boxW + SHADOW_OFF},${boxTopY + SHADOW_OFF} ` +
            `L ${BOX_FRONT_X + boxW + BOX_DEPTH + SHADOW_OFF},${boxTopY - 10 + SHADOW_OFF} ` +
            `L ${BOX_FRONT_X + boxW + BOX_DEPTH + SHADOW_OFF},${boxTopY + BOX_H - 10 + SHADOW_OFF} ` +
            `L ${BOX_FRONT_X + boxW + SHADOW_OFF},${boxTopY + BOX_H + SHADOW_OFF} ` +
            `L ${BOX_FRONT_X + SHADOW_OFF},${boxTopY + BOX_H + SHADOW_OFF} Z`
          }
          fill="var(--color-border)"
        />

        {placed.map(({ f, x, peekAbove, renderH, seed }) => {
          const { tabX, tabW, tabH, lines } = measure(f, font);
          const active = tab === f.key;
          const highlighted = active && !keyholeActive;
          const index = tabs.findIndex(([k]) => k === f.key);
          const main = sketchyFolder(f.w, renderH, tabX, tabW, tabH, seed, 1.9);
          const ghost = sketchyFolder(f.w, renderH, tabX, tabW, tabH, seed + 1, 2.4);
          const rnd = mulberry32(seed + 9);
          const detail = [0, 1].map((k) => {
            const ly = tabH + 12 + k * 9 + (rnd() - 0.5) * 2;
            return `M ${f.w * 0.12},${ly} L ${f.w * (0.7 + rnd() * 0.15)},${ly + (rnd() - 0.5) * 1.5}`;
          });
          const startY = tabH / 2 - ((lines.length - 1) * lineH) / 2;
          return (
            <g key={f.key} transform={`translate(${x},${boxTopY - peekAbove})`}>
              <g
                ref={(el) => {
                  refs.current[f.key] = el;
                }}
                id={tabId(f.key)}
                role="tab"
                aria-label={f.title}
                aria-selected={highlighted}
                aria-controls={tabPanelId(f.key)}
                tabIndex={active ? 0 : -1}
                onClick={() => focusAndSelect(f.key)}
                onKeyDown={(e) => handleKeyDown(e, index)}
                className="data-folder"
                style={{ ['--rot' as string]: `${f.rot}deg`, transformOrigin: `${f.w / 2}px ${renderH}px` } as CSSProperties}
              >
                <title>{f.title}</title>
                <path d={main} transform="translate(5,5)" fill="var(--color-border)" />
                <path d={ghost} transform="translate(0.7,0.5)" fill="none" stroke="var(--color-border)" strokeWidth={1.3} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
                <path
                  d={main}
                  fill={f.color}
                  stroke={highlighted ? f.color : 'var(--color-border)'}
                  strokeWidth={highlighted ? 3.4 : 1.8}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {highlighted && (
                  <path d={main} fill="none" stroke="var(--color-border)" strokeWidth={1.1} strokeLinejoin="round" strokeLinecap="round" opacity={0.6} />
                )}
                {detail.map((d, k) => (
                  <path key={k} d={d} stroke="var(--color-border)" strokeWidth={1} opacity={0.5} strokeLinecap="round" fill="none" />
                ))}
                <path
                  d={sketchyRect(tabW - 6, tabH - 6, seed + 30, 1.2)}
                  transform={`translate(${tabX + 3},3)`}
                  fill="var(--color-surface)"
                  stroke="var(--color-border)"
                  strokeWidth={1.1}
                  strokeLinejoin="round"
                />
                <text
                  x={tabX + tabW / 2}
                  className="font-hand pointer-events-none"
                  fontWeight={700}
                  fontSize={font}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="var(--color-text)"
                >
                  {lines.map((line, li) => (
                    <tspan key={li} x={tabX + tabW / 2} y={startY + li * lineH}>
                      {line}
                    </tspan>
                  ))}
                </text>
              </g>
            </g>
          );
        })}

        <g className="pointer-events-none">
          <path
            d={`M ${BOX_FRONT_X + boxW},${boxTopY} L ${BOX_FRONT_X + boxW + BOX_DEPTH},${boxTopY - 10} L ${BOX_FRONT_X + boxW + BOX_DEPTH},${boxTopY + BOX_H - 10} L ${BOX_FRONT_X + boxW},${boxTopY + BOX_H} Z`}
            fill="var(--color-surface)"
            stroke="var(--color-border)"
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <path
            d={`M ${BOX_FRONT_X + boxW},${boxTopY} L ${BOX_FRONT_X + boxW + BOX_DEPTH},${boxTopY - 10} L ${BOX_FRONT_X + boxW + BOX_DEPTH},${boxTopY + BOX_H - 10} L ${BOX_FRONT_X + boxW},${boxTopY + BOX_H} Z`}
            fill="var(--color-border)"
            opacity={0.16}
          />
        </g>

        <BoxFront boxW={boxW} boxTopY={boxTopY} onKeyholeClick={onKeyholeClick} keyholeLabel={keyholeLabel} keyholeActive={keyholeActive} />
      </svg>
    </div>
  );
}

function BoxFront({
  boxW,
  boxTopY,
  onKeyholeClick,
  keyholeLabel,
  keyholeActive = false,
}: {
  boxW: number;
  boxTopY: number;
  onKeyholeClick?: () => void;
  keyholeLabel?: string;
  keyholeActive?: boolean;
}) {
  const { t } = useTranslation();
  const handleHalfW = boxW * 0.07;
  const handleW = handleHalfW * 2;
  const handleH = BOX_H * 0.34;
  const handleR = handleHalfW;
  const handleCX = boxW * 0.5;
  const handleCY = BOX_H * 0.55;
  const handleTopX = handleCX - handleHalfW;
  const handleTopY = handleCY - handleH / 2;

  const keyR = 6;
  const keyWedgeLen = 14;
  const plateW = keyR * 4.6;
  const plateH = keyR * 6.2;
  const keyPlateX = boxW - plateW - 14;
  const keyPlateY = (BOX_H - plateH) / 2;
  const keyScrews: Array<[number, number]> = [
    [6, 6],
    [plateW - 6, 6],
    [6, plateH - 6],
    [plateW - 6, plateH - 6],
  ];

  const label = t('data.tab').toUpperCase();
  const CHARS_AT_FULL_SIZE = 5;
  const stickerFont =
    label.length <= CHARS_AT_FULL_SIZE
      ? 19
      : Math.max(11, Math.floor((19 * CHARS_AT_FULL_SIZE) / label.length));
  const stickerW = 92;
  const stickerH = 34;
  const stickerX = 16;
  const stickerY = (BOX_H - stickerH) / 2;

  return (
    <g transform={`translate(${BOX_FRONT_X},${boxTopY})`}>
      <path d={sketchyRect(boxW, BOX_H, 900, 2.4)} transform="translate(0.8,0.6)" fill="none" stroke="var(--color-border)" strokeWidth={1.4} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
      <path d={sketchyRect(boxW, BOX_H, 901, 1.9)} fill="var(--color-surface)" stroke="var(--color-border)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <path d={`M 4,2 L ${boxW - 4},1 L ${boxW - 6},13 L 6,14 Z`} fill="var(--color-border)" opacity={0.32} />
      <path d={jitteredU(handleW, handleH, handleR, 958, 1)} transform={`translate(${handleTopX + 5},${handleTopY + 5})`} fill="var(--color-border)" />
      <path d={jitteredU(handleW, handleH, handleR, 960, 1.6)} transform={`translate(${handleTopX + 0.8},${handleTopY + 0.6})`} fill="none" stroke="var(--color-border)" strokeWidth={1.6} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
      <path d={jitteredU(handleW, handleH, handleR, 961, 1.2)} transform={`translate(${handleTopX},${handleTopY})`} fill="var(--color-bg)" stroke="var(--color-border)" strokeWidth={2.6} strokeLinejoin="round" />
      <g
        transform={`translate(${keyPlateX},${keyPlateY})`}
        {...(onKeyholeClick
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': keyholeLabel,
              'aria-pressed': keyholeActive,
              className: `data-keyhole${keyholeActive ? ' data-keyhole-active' : ''}`,
              onClick: (e: MouseEvent<SVGGElement>) => {
                e.stopPropagation();
                onKeyholeClick();
              },
              onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onKeyholeClick();
                }
              },
            }
          : {})}
      >
        <path d={sketchyRect(plateW, plateH, 930, 1.6)} transform="translate(3,3)" fill="var(--color-border)" />
        <path d={sketchyRect(plateW, plateH, 931, 1.6)} transform="translate(0.7,0.5)" fill="none" stroke="var(--color-border)" strokeWidth={1.3} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <path d={sketchyRect(plateW, plateH, 932, 1.3)} fill={PLATE_COLOR} stroke={keyholeActive ? PLATE_COLOR : 'var(--color-border)'} strokeWidth={keyholeActive ? 3.4 : 2} strokeLinejoin="round" />
        {keyholeActive && <path d={sketchyRect(plateW, plateH, 932, 1.3)} fill="none" stroke="var(--color-border)" strokeWidth={1.1} opacity={0.6} strokeLinejoin="round" />}
        {keyScrews.map(([sx, sy], i) => (
          <circle key={i} cx={sx} cy={sy} r={2.8} fill="#6e7377" stroke="var(--color-border)" strokeWidth={1.1} />
        ))}
        <g transform={`translate(${plateW / 2},${plateH / 2 - 3})`}>
          <path d={jitteredWedge(keyR * 0.5, keyR * 0.2, keyWedgeLen, 942, 0.8)} fill="#1b1b1b" />
          <path d={jitteredCircle(keyR, 944, 1)} fill="#1b1b1b" stroke="var(--color-border)" strokeWidth={1.2} strokeLinejoin="round" />
        </g>
      </g>
      <g transform={`translate(${stickerX},${stickerY}) rotate(-3, ${stickerW / 2}, ${stickerH / 2})`}>
        <path d={sketchyRect(stickerW, stickerH, 970, 1.6)} transform="translate(6,6)" fill="var(--color-border)" />
        <path d={sketchyRect(stickerW, stickerH, 971, 2)} transform="translate(0.8,0.6)" fill="none" stroke="var(--color-border)" strokeWidth={1.4} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <path d={sketchyRect(stickerW, stickerH, 972, 1.6)} fill="var(--color-gold)" stroke="var(--color-border)" strokeWidth={2} strokeLinejoin="round" />
        <text x={stickerW / 2} y={stickerH / 2 + 1} textAnchor="middle" dominantBaseline="middle" className="font-hand" fontWeight={700} fontSize={stickerFont} fill="var(--color-on-gold)">
          {label}
        </text>
      </g>
    </g>
  );
}
