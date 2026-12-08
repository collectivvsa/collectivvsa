// The plain theme's top card on the Union tab, drawing the heading, action and note it is given.
import type { ClipboardCardProps } from '../../art';
import { Card } from '../../../components/ui/Card';
import { cardMark } from '../../../components/cardMark';
import { LineNoteMark } from '../LineMark';

export function PlainClipboardCard({ heading, headingAside, header, note, children, arcNote }: ClipboardCardProps) {
  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="font-display text-base font-semibold">{heading}</span>
            {headingAside}
          </div>
          {header}
        </div>
        <LineNoteMark name="fist" className="shrink-0" fill="var(--color-gold)" {...cardMark('fist')} />
      </div>
      {note}
      <div className="mt-3">{children}</div>
      <div className="mt-4">{arcNote}</div>
    </Card>
  );
}
