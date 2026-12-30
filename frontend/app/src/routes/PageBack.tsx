// The "← Back" at the top of the reading pages. A page read on top of a form leaves it to the box, which
// keeps its own in view.
import { useContext, type ReactNode } from 'react';
import { InReadOver } from './inReadOver';
import { useGoBack } from './useGoBack';

export function BackControl({ onClick, className = '', children }: { onClick: () => void; className?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 bg-transparent border-0 p-0 cursor-pointer ${className}`}
    >
      {children}
    </button>
  );
}

export function PageBack({ fallback, className, children }: { fallback?: string; className: string; children: ReactNode }) {
  const goBack = useGoBack(fallback);
  if (useContext(InReadOver)) return null;
  return (
    <BackControl onClick={goBack} className={className}>
      {children}
    </BackControl>
  );
}
