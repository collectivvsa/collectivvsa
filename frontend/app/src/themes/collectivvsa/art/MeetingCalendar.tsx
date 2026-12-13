// The meeting card's tear-off calendar, showing the meeting's month, day and weekday.

import type { MeetingCalendarProps } from '../../art';

const INK = 'var(--color-border)';
const PAPER = 'var(--color-bg)';
const HEADER = 'var(--color-red)';
const HEADER_TEXT = '#f7f4ec';
const HOLE = 'var(--color-surface)';
const MARKER = 'var(--color-red)';
const MUTED = 'var(--color-muted)';

const VIEW_BOX = '36 49 194 248';

const cardX = 40,
  cardY = 60,
  cardW = 180,
  cardH = 220,
  headerH = 55;
const RING_FRACTIONS = [0.22, 0.5, 0.78];

function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scribbleCircle(cx: number, cy: number, rx: number, ry: number, seed: number, jitter: number): string {
  const rnd = mulberry32(seed);
  const steps = 26;
  const gapSteps = 3;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps - gapSteps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const j = (rnd() - 0.5) * jitter;
    pts.push([cx + Math.cos(t) * (rx + j), cy + Math.sin(t) * (ry + j)]);
  }
  let d = `M ${pts[0][0]},${pts[0][1]} `;
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i][0] + pts[i + 1][0]) / 2;
    const midY = (pts[i][1] + pts[i + 1][1]) / 2;
    d += `Q ${pts[i][0]},${pts[i][1]} ${midX},${midY} `;
  }
  return d;
}

export function MeetingCalendar({ month: MONTH, day: DATE, weekday: WEEKDAY }: MeetingCalendarProps) {
  const whiteTop = cardY + headerH,
    whiteBottom = cardY + cardH - 40;
  const numCX = cardX + cardW / 2,
    numCY = (whiteTop + whiteBottom) / 2;
  const dayFontSize = DATE.length > 1 ? 65 : 78;

  return (
    <svg viewBox={VIEW_BOX} className="h-auto w-full overflow-visible" aria-hidden="true" style={{ fontFamily: 'Arial, Helvetica, sans-serif' }}>
      <g fill={INK} transform="translate(8,14)">
        <rect x={cardX} y={cardY} width={cardW} height={cardH} />
        {RING_FRACTIONS.map((f) => (
          <circle key={f} cx={cardX + cardW * f} cy={cardY} r={7} />
        ))}
      </g>

      <rect x={cardX} y={cardY} width={cardW} height={cardH} fill={PAPER} stroke={INK} strokeWidth={4} />
      <rect x={cardX} y={cardY} width={cardW} height={headerH} fill={HEADER} />
      <path d={`M ${cardX},${cardY + headerH} L ${cardX + cardW},${cardY + headerH}`} stroke={INK} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
      <text x={cardX + cardW / 2} y={cardY + headerH / 2 + 8} textAnchor="middle" fontSize={MONTH.length > 6 ? 20 : 26} fontWeight={900} fill={HEADER_TEXT} letterSpacing={MONTH.length > 6 ? 1 : 2}>
        {MONTH}
      </text>

      {RING_FRACTIONS.map((f) => (
        <circle key={f} cx={cardX + cardW * f} cy={cardY} r={7} fill={HOLE} stroke={INK} strokeWidth={3} />
      ))}

      <text x={numCX} y={numCY + (DATE.length > 1 ? 22 : 26)} textAnchor="middle" fontSize={dayFontSize} fontWeight={900} fill={INK}>
        {DATE}
      </text>

      <text x={cardX + cardW / 2} y={cardY + cardH - 22} textAnchor="middle" fontSize={WEEKDAY.length > 7 ? 17 : 20} fontWeight={700} fill={MUTED} letterSpacing={WEEKDAY.length > 7 ? 2 : 3}>
        {WEEKDAY}
      </text>

      <rect x={cardX} y={cardY} width={cardW} height={cardH} fill="none" stroke={INK} strokeWidth={4} />

      <path d={scribbleCircle(numCX, numCY + 2, 74, 44, 42, 3)} fill="none" stroke={MARKER} strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
    </svg>
  );
}
