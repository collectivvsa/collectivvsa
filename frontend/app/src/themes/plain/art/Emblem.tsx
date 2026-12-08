// The plain theme's emblem for an organizer or co-organizer: the chosen colour as a disc with the chosen
// shape on it.
import { createElement } from 'react';
import type { EmblemProps } from '../../art';
import { EMBLEM_COLOR_HEX, OPERATOR_EMBLEM, OPERATOR_EMBLEM_COLOR_HEX, type EmblemColor, type OperatorEmblemColor } from '../../../components/emblemKeys';
import { LINE_EMBLEMS } from '../icons';

const INK = '#14181c';

export function PlainEmblem({ emblem, size = 40, className, style }: EmblemProps) {
  const operator = emblem.shape === OPERATOR_EMBLEM;
  const fill = operator ? OPERATOR_EMBLEM_COLOR_HEX[emblem.color as OperatorEmblemColor] : EMBLEM_COLOR_HEX[emblem.color as EmblemColor];
  const ring = operator && emblem.secondaryColor ? OPERATOR_EMBLEM_COLOR_HEX[emblem.secondaryColor] : null;
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      style={style}
      aria-hidden="true"
      focusable="false"
      data-emblem={emblem.shape}
    >
      <circle cx={12} cy={12} r={ring ? 10.75 : 11.5} fill={fill} stroke={ring ?? 'none'} strokeWidth={ring ? 1.5 : 0} />
      <g transform="translate(5.5 5.5) scale(0.5417)" fill="none" stroke={INK} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
        {LINE_EMBLEMS[emblem.shape].map(([tag, attrs], i) => createElement(tag, { key: i, ...attrs }))}
      </g>
    </svg>
  );
}
