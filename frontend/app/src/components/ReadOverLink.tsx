// A link to one of the app's reading pages that opens it on top of the current page, so that a form being
// filled in is not lost.
import type { MouseEvent, ReactNode } from 'react';
import { useReadOver } from '../routes/readOver';

export function isPlainPress(event: MouseEvent): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function ReadOverLink({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const { open } = useReadOver();
  return (
    <a
      href={to}
      className={className}
      onClick={(event) => {
        if (!isPlainPress(event)) return;
        event.preventDefault();
        open(to);
      }}
    >
      {children}
    </a>
  );
}
