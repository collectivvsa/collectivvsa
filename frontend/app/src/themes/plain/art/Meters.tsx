// The plain theme's meters: the progress bar for the union drive and "Where we stand", and a bar per area
// for coverage.
import { useId } from 'react';
import type { CoverageBuildingProps, PaneState, PaneSwatchProps, ThermometerProps } from '../../art';

const INSET = 5;
const TRACK_Y = 4;
const TRACK_H = 10;
const TENTHS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

export function plainMeterTickAt(pct: number, width: number): number {
  return INSET + (Math.min(100, Math.max(0, pct)) / 100) * (width - INSET * 2);
}

export function PlainThermometer({ width, raw, majors, tone }: ThermometerProps) {
  const clipId = `plain-meter${useId()}`;
  const end = plainMeterTickAt(raw, width);
  return (
    <svg viewBox={`0 0 ${width} 26`} width="100%" height={26} className="block overflow-visible" aria-hidden="true">
      <rect x={INSET / 2} y={TRACK_Y} width={width - INSET} height={TRACK_H} rx={TRACK_H / 2} fill="var(--color-surface-raised)" stroke="var(--color-border)" strokeWidth={1} />
      <clipPath id={clipId}>
        <rect x={0} y={0} width={end} height={26} />
      </clipPath>
      <rect x={INSET / 2} y={TRACK_Y} width={width - INSET} height={TRACK_H} rx={TRACK_H / 2} fill={tone(raw)} clipPath={`url(#${clipId})`} />
      {TENTHS.map((pct) => {
        const major = majors.includes(pct);
        const x = plainMeterTickAt(pct, width);
        return <line key={pct} x1={x} x2={x} y1={TRACK_Y + TRACK_H + 3} y2={TRACK_Y + TRACK_H + (major ? 10 : 6)} stroke="var(--color-muted)" strokeWidth={major ? 2 : 1} strokeLinecap="round" />;
      })}
    </svg>
  );
}

const PANE_STYLE: Record<PaneState, { background: string; backgroundImage?: string }> = {
  lit: { background: 'var(--color-gold)' },
  dark: { background: 'var(--color-surface-raised)' },
  glass: { background: 'var(--color-surface-raised)', backgroundImage: 'repeating-linear-gradient(135deg, var(--color-border) 0 2px, transparent 2px 6px)' },
};

export function PlainPaneSwatch({ state }: PaneSwatchProps) {
  return <span aria-hidden="true" className="inline-block h-3 w-3 shrink-0 rounded-sm border border-border" style={PANE_STYLE[state]} data-pane={state} />;
}

export function PlainCoverageBuilding({ floors, unchosen }: CoverageBuildingProps) {
  return (
    <div aria-hidden="true" data-testid="coverage-building" data-tutorial="coverage-building" className="flex flex-col gap-2">
      {floors.map((floor) => {
        const glass = floor.share === null;
        const width = glass ? 100 : Math.min(1, floor.share!) * 100;
        return (
          <div
            key={floor.id}
            data-plaque={floor.id}
            data-mine={floor.mine || undefined}
            className={`rounded-lg border px-3 py-2 ${floor.mine ? 'border-gold bg-gold/10' : 'border-border bg-surface'}`}
          >
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-semibold text-text">{floor.name}</span>
              <span className="shrink-0 text-xs text-muted">{floor.countLine}</span>
            </div>
            <div className="mt-1.5 h-2.5 overflow-hidden rounded-full border border-border" style={PANE_STYLE.dark}>
              <div className="h-full" style={{ width: `${width}%`, ...(glass ? PANE_STYLE.glass : PANE_STYLE.lit) }} />
            </div>
          </div>
        );
      })}
      {unchosen && <div className="text-xs text-muted">{unchosen}</div>}
    </div>
  );
}
