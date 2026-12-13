// The union drive's pledge meter, a thermometer laid on its side.
import { useId } from 'react';
import type { ThermometerProps } from '../../art';

const VB_H = 32;
const CX = 13;
const CY = 11;
const R = 9;
const H = 5.5;
const R_IN = 6;
const H_IN = 2.8;
const END_INSET = 9;
const SHADOW_X = 3;
const SHADOW_Y = 3;
const STROKE = 3;

function glass(r: number, h: number, xEnd: number): string {
  const dx = Math.sqrt(r * r - h * h);
  const x0 = CX + dx;
  const capX = xEnd - h;
  return [
    `M ${x0.toFixed(2)},${CY - h}`,
    `L ${capX},${CY - h}`,
    `A ${h} ${h} 0 0 1 ${capX},${CY + h}`,
    `L ${x0.toFixed(2)},${CY + h}`,
    `A ${r} ${r} 0 1 1 ${x0.toFixed(2)},${CY - h}`,
    'Z',
  ].join(' ');
}

export function xForPct(pct: number, xEnd: number): number {
  const start = CX + Math.sqrt(R_IN * R_IN - H_IN * H_IN);
  return start + (Math.min(100, Math.max(0, pct)) / 100) * (xEnd - start);
}

export function thermometerTickAt(pct: number, width: number): number {
  return xForPct(pct, width - END_INSET);
}

const TENTHS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

export function Thermometer({
  width: vbW,
  raw,
  majors,
  tone,
}: ThermometerProps) {
  const xEnd = vbW - END_INSET;
  const pct = Math.min(100, Math.max(0, raw));
  const outer = glass(R, H, xEnd);
  const inner = glass(R_IN, H_IN, xEnd);
  const ticks = TENTHS.map((p) => ({ pct: p, major: majors.includes(p) }));
  const clipId = `pledge-fill${useId()}`;

  return (
    <>
      <svg
        viewBox={`0 0 ${vbW} ${VB_H}`}
        width="100%"
        height={VB_H}
        className="block overflow-visible"
        aria-hidden="true"
      >
        <path d={outer} transform={`translate(${SHADOW_X},${SHADOW_Y})`} fill="var(--color-border)" />
        <path d={outer} fill="var(--color-surface)" stroke="var(--color-border)" strokeWidth={STROKE} strokeLinejoin="round" />

        <clipPath id={clipId}>
          <rect x={0} y={0} width={xForPct(pct, xEnd)} height={VB_H} />
        </clipPath>
        <path d={inner} fill={tone(raw)} clipPath={`url(#${clipId})`} />

        {ticks.map((tick) => (
          <path
            key={tick.pct}
            d={`M ${xForPct(tick.pct, xEnd)},${CY + H + 3} L ${xForPct(tick.pct, xEnd)},${CY + H + (tick.major ? 12 : 7)}`}
            stroke="var(--color-border)"
            strokeWidth={tick.major ? 3.5 : 2.5}
            strokeLinecap="round"
            opacity={tick.major ? 1 : 0.55}
          />
        ))}
      </svg>
    </>
  );
}
