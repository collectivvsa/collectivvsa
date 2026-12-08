// A progress bar with optional marked thresholds. It shows only the numbers it is given.
export interface ProgressMarker {
  pct: number;
  label: string;
}

export function ProgressBar({
  value,
  max,
  markers = [],
  valueText,
  className = '',
}: {
  value: number;
  max: number;
  markers?: ProgressMarker[];
  valueText?: string;
  className?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;

  return (
    <div className={className}>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={valueText}
        className="relative h-4 rounded-sm bg-surface border-2 border-border overflow-hidden"
      >
        <div className="h-full bg-teal transition-[width] duration-500" style={{ width: `${pct}%` }} />
        {markers.map((m) => (
          <div
            key={m.pct}
            aria-hidden="true"
            className="absolute top-0 bottom-0 w-px bg-text/40"
            style={{ left: `${Math.min(100, Math.max(0, m.pct))}%` }}
          />
        ))}
      </div>
      {markers.length > 0 && (
        <div className="relative h-4 mt-1" aria-hidden="true">
          {markers.map((m) => (
            <span
              key={m.pct}
              className="absolute -translate-x-1/2 text-[10px] text-muted whitespace-nowrap"
              style={{ left: `${Math.min(100, Math.max(0, m.pct))}%` }}
            >
              {m.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
