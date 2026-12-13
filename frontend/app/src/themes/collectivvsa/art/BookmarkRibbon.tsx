// A bookmark in the navigator above the feed, carrying its number.
import type { BookmarkRibbonProps } from '../../art';

const VIEW_BOX = '101.0 41.0 126.0 264.0';
const BODY = 'M 104.0,44.0 L 170.0,44.0 L 216.0,90.0 L 216.0,288.0 L 160.0,222.0 L 104.0,288.0 Z';
const FOLD = 'M 170.0,44.0 L 216.0,90.0 L 170.0,90.0 Z';

const SHADOW_X = 8;
const SHADOW_Y = 14;
const STROKE = 6;

export function BookmarkRibbon({ scope, highPriority = false, number, className }: BookmarkRibbonProps) {
  const isShared = scope === 'global';
  const fill = highPriority ? 'var(--color-red)' : isShared ? 'var(--color-teal)' : 'var(--color-gold)';
  const onFill = highPriority || isShared ? 'var(--color-surface)' : 'var(--color-on-gold)';
  return (
    <span className={`inline-flex justify-center ${className ?? ''}`} aria-hidden="true">
      <svg viewBox={VIEW_BOX} className="h-full w-full" fill="none">
        <g transform={`translate(${SHADOW_X},${SHADOW_Y})`} fill="var(--color-border)">
          <path d={BODY} />
          <path d={FOLD} />
        </g>
        <g stroke="var(--color-border)" strokeWidth={STROKE} strokeLinejoin="round">
          <path d={BODY} fill={fill} />
          <path d={FOLD} fill={`color-mix(in srgb, ${fill} 70%, #000)`} />
        </g>
        <text
          x="160"
          y="150"
          textAnchor="middle"
          dominantBaseline="central"
          className="font-mono"
          fontSize="86"
          fontWeight="700"
          fill={onFill}
          stroke="none"
        >
          {number}
        </text>
      </svg>
    </span>
  );
}
