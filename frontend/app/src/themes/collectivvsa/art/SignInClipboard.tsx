// The drawn sign-up clipboard beside the union drive's section.
import { useTranslation } from 'react-i18next';

const INK = 'var(--color-on-gold)';
const WOOD = 'var(--color-gold-dim)';
const SHEET = '#f7f1e3';
const METAL = '#9aa0a6';
const PEN_CAP = 'var(--color-red)';

function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sketchyRect(w: number, h: number, seed: number, jitter = 2): string {
  const rnd = mulberry32(seed);
  const r = Math.min(5, h * 0.04);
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

function penOutline(seed: number, jitter: number, penW: number, penH: number, penTaper: number): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  const bodyBottom = penH - penTaper;
  const pts: Array<[number, number]> = [
    [0, 0],
    [penW, 0],
    [penW, bodyBottom],
    [penW / 2, penH],
    [0, bodyBottom],
  ];
  let d = `M ${pts[0][0] + j()},${pts[0][1] + j()} `;
  for (let i = 1; i < pts.length; i++) d += `L ${pts[i][0] + j()},${pts[i][1] + j()} `;
  return d + 'Z';
}

export function SignInClipboard({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const boardX = 18,
    boardY = 24,
    boardW = 224,
    boardH = 276;
  const paperX = boardX + 16,
    paperY = boardY + 42;
  const paperW = boardW - 32,
    paperH = boardH - 66;
  const clipW = 90,
    clipH = 30;
  const clipX = boardX + (boardW - clipW) / 2,
    clipY = boardY + 8;
  const penW = 14,
    penH = 132,
    penTaper = 22,
    penCapH = 34;
  const bodyBottom = penH - penTaper;

  const divRnd = mulberry32(915);
  const dividerY1 = 36 + (divRnd() - 0.5);
  const dividerY2 = 36 + (divRnd() - 0.5);
  const rowRnd = mulberry32(920);
  const rowStartY = 58,
    rowGap = 30;
  const rows = Array.from({ length: 6 }, (_, i) => {
    const ly = rowStartY + i * rowGap;
    const y1 = ly - 3 + (rowRnd() - 0.5);
    const y2 = ly - 3 + (rowRnd() - 0.5);
    return { i, ly, y1, y2 };
  });
  const leverRnd = mulberry32(935);
  const leverAY1 = clipH * 0.4 + (leverRnd() - 0.5);
  const leverAY2 = clipH * 0.4 + (leverRnd() - 0.5);
  const leverBY1 = clipH * 0.65 + (leverRnd() - 0.5);
  const leverBY2 = clipH * 0.65 + (leverRnd() - 0.5);

  return (
    <svg viewBox="0 0 260 320" className={`h-auto w-full overflow-visible ${className}`} aria-hidden="true">
      <path fill={INK} d={sketchyRect(boardW, boardH, 900, 2)} transform={`translate(${boardX + 6},${boardY + 6})`} />
      <path fill="none" stroke={INK} opacity={0.35} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" d={sketchyRect(boardW, boardH, 901, 2.2)} transform={`translate(${boardX + 0.8},${boardY + 0.6})`} />
      <path fill={WOOD} stroke={INK} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" d={sketchyRect(boardW, boardH, 902, 1.7)} transform={`translate(${boardX},${boardY})`} />

      <g transform={`translate(${paperX},${paperY})`}>
        <path fill={INK} d={sketchyRect(paperW, paperH, 910, 1.8)} transform="translate(4,4)" />
        <path fill="none" stroke={INK} opacity={0.35} strokeWidth={1.3} strokeLinejoin="round" strokeLinecap="round" d={sketchyRect(paperW, paperH, 911, 2)} transform="translate(0.7,0.5)" />
        <path fill={SHEET} stroke={INK} strokeWidth={1.9} strokeLinejoin="round" strokeLinecap="round" d={sketchyRect(paperW, paperH, 912, 1.5)} />
        <text x={paperW / 2} y={26} fontSize={18} fontFamily="var(--font-hand)" fontWeight={700} textAnchor="middle" fill={INK}>
          {t('committee.sheetHeading')}
        </text>
        <path stroke="rgba(18,18,18,0.4)" strokeWidth={1.4} strokeLinecap="round" fill="none" d={`M 14,${dividerY1} L ${paperW - 14},${dividerY2}`} />
        {rows.map(({ i, ly, y1, y2 }) => (
          <g key={i}>
            <text x={16} y={ly} fontSize={13} fontFamily="var(--font-hand)" fill="rgba(18,18,18,0.55)">
              {i + 1}.
            </text>
            <path stroke="rgba(18,18,18,0.4)" strokeWidth={1.3} strokeLinecap="round" fill="none" d={`M 34,${y1} L ${paperW - 14},${y2}`} />
          </g>
        ))}
        <text x={38} y={rowStartY - 6} fontSize={13} fontFamily="var(--font-hand)" fill={INK}>
          Sam G.
        </text>
        <text x={38} y={rowStartY + rowGap - 6} fontSize={13} fontFamily="var(--font-hand)" fill={INK}>
          Merry B.
        </text>
      </g>

      <g transform={`translate(${clipX},${clipY})`}>
        <path fill={INK} d={sketchyRect(clipW, clipH, 930, 1.6)} transform="translate(4,4)" />
        <path fill="none" stroke={INK} opacity={0.35} strokeWidth={1.3} strokeLinejoin="round" strokeLinecap="round" d={sketchyRect(clipW, clipH, 931, 1.8)} transform="translate(0.6,0.5)" />
        <path fill={METAL} stroke={INK} strokeWidth={1.9} d={sketchyRect(clipW, clipH, 932, 1.4)} />
        <path fill="none" stroke={INK} opacity={0.35} strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" d={`M 14,${leverAY1} L ${clipW - 14},${leverAY2}`} />
        <path fill="none" stroke={INK} opacity={0.35} strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" d={`M 14,${leverBY1} L ${clipW - 14},${leverBY2}`} />
      </g>

      <g transform={`translate(${paperX + paperW * 0.62},${paperY + paperH * 0.32}) rotate(28)`}>
        <path fill={INK} d={penOutline(940, 1.2, penW, penH, penTaper)} transform="translate(4,4)" />
        <path fill={METAL} d={`M 0,${bodyBottom} L ${penW},${bodyBottom} L ${penW / 2},${penH} Z`} />
        <rect x={0} y={penCapH} width={penW} height={bodyBottom - penCapH} fill={SHEET} />
        <rect x={0} y={0} width={penW} height={penCapH} fill={PEN_CAP} />
        <path fill="none" stroke={INK} opacity={0.35} strokeWidth={1.1} strokeLinejoin="round" strokeLinecap="round" d={penOutline(941, 1.4, penW, penH, penTaper)} transform="translate(0.6,0.5)" />
        <path fill="none" stroke={INK} strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" d={penOutline(942, 1, penW, penH, penTaper)} />
      </g>

      <path
        fill="none"
        stroke={INK}
        opacity={0.35}
        strokeWidth={1.3}
        strokeLinecap="round"
        strokeLinejoin="round"
        d={`M ${clipX + clipW * 0.2},${clipY + clipH} C ${clipX},${clipY + 40} ${paperX + paperW * 0.5},${paperY + 30} ${paperX + paperW * 0.62 + 6},${paperY + paperH * 0.32 + 6}`}
      />
    </svg>
  );
}
