// The union drive's pledge meter: a thermometer marked at the two thresholds. Visual only.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { UNION_FLOOR, UNION_BENCHMARK } from './constants';
import { useActiveTheme } from '../../themes/store';

const FALLBACK_W = 320;

export const MARKER_GAP = 8;

export function markersCollide(apart: number, floorW: number, targetW: number): boolean {
  return floorW / 2 + targetW / 2 + MARKER_GAP > apart;
}

const FLOOR_PCT = UNION_FLOOR * 100;
const TARGET_PCT = UNION_BENCHMARK * 100;

export function mercuryTone(pct: number): string {
  if (pct >= TARGET_PCT) return 'var(--color-red)';
  if (pct >= FLOOR_PCT) return 'var(--color-gold)';
  return 'var(--color-teal)';
}

export function PledgeMeter({
  value,
  max,
  valueText,
  className = '',
}: {
  value: number;
  max: number;
  valueText?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const [hostRef, vbW] = useMeasuredWidth();
  const { tickAt, tickLeft } = useMeterTicks();

  const floorRef = useRef<HTMLSpanElement>(null);
  const targetRef = useRef<HTMLSpanElement>(null);
  const [stacked, setStacked] = useState(false);
  useLayoutEffect(() => {
    const floor = floorRef.current;
    const target = targetRef.current;
    if (!floor || !target) return;
    const apart = tickAt(TARGET_PCT, vbW) - tickAt(FLOOR_PCT, vbW);
    if (!floor.offsetWidth || !target.offsetWidth || !apart) return;
    setStacked(markersCollide(apart, floor.offsetWidth, target.offsetWidth));
  }, [vbW, tickAt, t]);

  const raw = max > 0 ? (value / max) * 100 : 0;
  const label = (pctAt: number) => tickLeft(pctAt, vbW);

  return (
    <div
      ref={hostRef}
      className={className}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
    >
      <ThermometerTube vbW={vbW} raw={raw} majors={[FLOOR_PCT, TARGET_PCT]} tone={mercuryTone} />
      {stacked ? (
        <div className="mt-1" aria-hidden="true">
          {[
            { pct: FLOOR_PCT, text: t('committee.markerFloor'), ref: floorRef },
            { pct: TARGET_PCT, text: t('committee.markerTarget'), ref: targetRef },
          ].map((m) => (
            <span
              key={m.pct}
              ref={m.ref}
              className="block w-fit -translate-x-1/2 whitespace-nowrap text-[10px] leading-tight text-muted"
              style={{ marginLeft: label(m.pct) }}
            >
              {m.text}
            </span>
          ))}
        </div>
      ) : (
        <div className="relative mt-1 h-4" aria-hidden="true">
          {[
            { pct: FLOOR_PCT, text: t('committee.markerFloor'), ref: floorRef },
            { pct: TARGET_PCT, text: t('committee.markerTarget'), ref: targetRef },
          ].map((m) => (
            <span
              key={m.pct}
              ref={m.ref}
              className="absolute -translate-x-1/2 whitespace-nowrap text-[10px] text-muted"
              style={{ left: label(m.pct) }}
            >
              {m.text}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function useMeasuredWidth(): [RefObject<HTMLDivElement | null>, number] {
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0;
      if (w > 0) setWidth(w);
    });
    ro.observe(host);
    return () => ro.disconnect();
  }, []);
  return [hostRef, width ?? FALLBACK_W];
}

export function ThermometerTube({ vbW, raw, majors, tone }: { vbW: number; raw: number; majors: readonly number[]; tone: (pct: number) => string }) {
  const { art } = useActiveTheme();
  return <art.Thermometer width={vbW} raw={raw} majors={majors} tone={tone} />;
}

export function useMeterTicks(): { tickAt: (pct: number, vbW: number) => number; tickLeft: (pct: number, vbW: number) => string } {
  const { meterTickAt } = useActiveTheme();
  return {
    tickAt: meterTickAt,
    tickLeft: (pct, vbW) => `${(meterTickAt(pct, vbW) / vbW) * 100}%`,
  };
}
