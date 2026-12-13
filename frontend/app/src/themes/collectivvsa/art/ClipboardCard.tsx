// The frame of the Union tab's top section, with the drawn sign-up clipboard beside it.
import type { ClipboardCardProps } from '../../art';
import { Card } from '../../../components/ui/Card';
import { cardMark } from '../../../components/cardMark';
import { EmblemNoteMark as NoteMark } from '../EmblemNoteMark';
import { SignInClipboard } from './SignInClipboard';

export function ClipboardCard({ heading, headingAside, header, note, children, arcNote }: ClipboardCardProps) {
  return (
    <div className="relative mb-4 sm:mb-[26px]">
      <div className="pointer-events-none absolute bottom-[-28px] left-[-16px] z-10 w-[110px] sm:bottom-[-32px] sm:left-[-28px] sm:w-[236px]">
        <SignInClipboard />
      </div>
      <Card>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="min-w-0">
            <div className="mb-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="font-display text-base font-semibold">{heading}</span>
              {headingAside}
            </div>
            {header}
          </div>
          <NoteMark
            name="fist"
            className="shrink-0"
            fill="var(--color-gold)"
            shadow="var(--mark-shadow)"
            {...cardMark('fist')}
          />
        </div>
        {note}
        <div className="relative mt-3 sm:pl-[190px]">
          <div className="sm:min-h-[140px]">{children}</div>
          <div className="min-h-[110px] pl-[76px] sm:min-h-0 sm:pl-0">
            <div className="mt-4">{arcNote}</div>
          </div>
        </div>
      </Card>
    </div>
  );
}
