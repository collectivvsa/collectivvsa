// A plain box that holds part of a screen. Purely visual: it keeps and sends nothing.
import type { HTMLAttributes, Ref } from 'react';

export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
  return <div {...props} className={`bg-surface border-2 border-border rounded-md p-6 shadow-lg ${className}`} />;
}
