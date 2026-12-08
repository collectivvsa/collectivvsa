// A folded card in the event stack: its picture, heading and status line, in the open card's words.
import type { ReactNode } from 'react';

const TONE = { red: 'text-red', green: 'text-green', olive: 'text-olive', muted: 'text-muted' } as const;

export function FoldedCard({
  art,
  heading,
  status,
  tone = 'muted',
}: {
  art?: ReactNode;
  heading: ReactNode;
  status?: ReactNode;
  tone?: keyof typeof TONE;
}) {
  return (
    <span className="flex items-center gap-3">
      {art && (
        <span aria-hidden="true" className="relative block w-11 shrink-0">
          <span className="block w-[88px] [&>*]:!m-0 [&>*]:!max-w-full [&_svg]:!h-auto [&_svg]:!max-w-full" style={{ zoom: 0.5 }}>
            {art}
          </span>
        </span>
      )}
      <span className="block min-w-0 flex-1">
        <span className="block font-display text-[15px] font-semibold leading-snug">{heading}</span>
        {status && <span className={`block text-[13px] leading-snug ${TONE[tone]}`}>{status}</span>}
      </span>
    </span>
  );
}
