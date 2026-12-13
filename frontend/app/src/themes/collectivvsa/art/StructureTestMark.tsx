// The tally mark drawn at the corner of the structure test card.
import type { CSSProperties } from 'react';
import type { StructureTestMarkProps } from '../../art';
import { CARD_MARK_BANDS } from '../cardMarkBands';
import { EmblemNoteMark } from '../EmblemNoteMark';

const MARK_SIZE = 104;
const BAND = (CARD_MARK_BANDS.tally * MARK_SIZE) / 80;
const BOX: CSSProperties = { marginTop: -(14 + BAND), marginLeft: -18 };

export function StructureTestMark({ corner }: StructureTestMarkProps) {
  return (
    <span className="relative inline-flex shrink-0" style={BOX}>
      <EmblemNoteMark name="tally" fill="var(--mark-neutral)" secondaryFill="var(--color-gold)" shadow="var(--mark-shadow)" size={MARK_SIZE} />
      {corner(BAND)}
    </span>
  );
}
