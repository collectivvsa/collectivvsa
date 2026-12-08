// The plain theme's event stack on the dashboard: each folded event as one row of a list, opened by a
// press.
import type { EventStackItemProps } from '../../art';

export function PlainEventStackItem({ folded, afterFolded, beforeFolded, onOpen, children }: EventStackItemProps) {
  if (!folded) return <>{children}</>;
  const top = afterFolded ? '-mt-px rounded-t-none' : 'rounded-t-xl';
  const bottom = beforeFolded ? 'rounded-b-none' : 'rounded-b-xl mb-5';
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-expanded={false}
      data-testid="event-stack-strip"
      className={`${top} ${bottom} relative block w-full cursor-pointer border border-border bg-surface px-4 py-2.5 text-left text-sm text-text transition-colors hover:z-10 hover:border-gold focus-visible:z-10 focus-visible:border-gold`}
    >
      {children}
    </button>
  );
}
