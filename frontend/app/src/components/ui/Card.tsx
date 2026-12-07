import type { HTMLAttributes } from 'react';

export function Card({ className = '', ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`bg-surface border-2 border-border rounded-md p-6 shadow-lg ${className}`} />;
}
