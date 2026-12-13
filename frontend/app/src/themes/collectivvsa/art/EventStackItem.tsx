// One card of the dashboard's event stack, folded as a strip tucked under the one before it.
import type { CSSProperties } from 'react';
import type { EventStackItemProps } from '../../art';

export function EventStackItem({ folded, afterFolded, beforeFolded, position, onOpen, children }: EventStackItemProps) {
  if (!folded) return <>{children}</>;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-expanded={false}
      data-testid="event-stack-strip"
      style={{ '--stack-z': 10 + position } as CSSProperties}
      className={`event-stack-strip relative block w-full cursor-pointer rounded-md border-2 border-border bg-surface px-4 py-3 text-left text-text shadow-lg ${
        afterFolded ? '-mt-3' : ''
      } ${beforeFolded ? 'mb-1' : 'mb-5'}`}
    >
      {children}
    </button>
  );
}
