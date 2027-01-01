// A row of buttons. When they do not fit side by side they go one below the other, equally wide.
import { useLayoutEffect, useRef, type HTMLAttributes } from 'react';

export function ButtonRow({ className = '', hidden, ...props }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = ref.current;
    if (!row?.parentElement) return;
    const fit = () => {
      if (row.getClientRects().length === 0) return;
      delete row.dataset.stacked;
      const tops = Array.from(row.children, (button) => (button as HTMLElement).offsetTop);
      if (tops.length > 1 && tops.every((top, i) => i === 0 || top > (tops[i - 1] ?? 0))) row.dataset.stacked = '';
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    for (const el of [row.parentElement, ...row.children]) observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [hidden]);
  return (
    <div
      {...props}
      hidden={hidden}
      ref={ref}
      className={`group/buttons flex flex-wrap data-stacked:grid data-stacked:w-fit ${className}`}
    />
  );
}
