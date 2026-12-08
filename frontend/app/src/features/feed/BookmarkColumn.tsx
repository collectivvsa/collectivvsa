// One column of the bookmark bar, shared or private, scrolling sideways when full. Visual only.
import { useCallback, useContext, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { BookmarkLabelsHidden } from './bookmarkLabels';

export function BookmarkColumn({ label, children }: { label: string; children: ReactNode }) {
  const labelHidden = useContext(BookmarkLabelsHidden);
  const trackRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState({ overflow: false, width: 0, left: 0 });

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const { scrollLeft, scrollWidth, clientWidth } = el;
    const overflow = scrollWidth - clientWidth > 1;
    const width = overflow ? (clientWidth / scrollWidth) * 100 : 0;
    const left = overflow ? (scrollLeft / scrollWidth) * 100 : 0;
    setThumb((prev) =>
      prev.overflow === overflow && Math.abs(prev.width - width) < 0.3 && Math.abs(prev.left - left) < 0.3
        ? prev
        : { overflow, width, left },
    );
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);
  useEffect(() => {
    measure();
  });

  const centeredFor = useRef<string | null>(null);
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const target = el.querySelector<HTMLElement>('[data-bookmark-priority]');
    if (!target) {
      centeredFor.current = null;
      return;
    }
    const key = target.getAttribute('data-bookmark-priority');
    if (!key || centeredFor.current === key || el.scrollWidth - el.clientWidth <= 1) return;
    const box = el.getBoundingClientRect();
    const t = target.getBoundingClientRect();
    el.scrollLeft += t.left - box.left - (box.width - t.width) / 2;
    centeredFor.current = key;
  });

  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el || !thumb.overflow) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
  };

  const drag = useRef<{ x: number; scroll: number } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el) return;
    drag.current = { x: e.clientX, scroll: el.scrollLeft };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const el = trackRef.current;
    if (!el || !drag.current) return;
    const trackW = e.currentTarget.parentElement?.clientWidth ?? el.clientWidth;
    const thumbPx = (el.clientWidth / el.scrollWidth) * trackW;
    const travel = Math.max(1, trackW - thumbPx);
    el.scrollLeft = drag.current.scroll + ((e.clientX - drag.current.x) / travel) * (el.scrollWidth - el.clientWidth);
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <section className="min-w-0">
      <div className="flex items-center gap-1">
        <h3 className={labelHidden ? 'sr-only' : 'text-muted text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap'}>{label}</h3>
        <div className="relative h-1.5 flex-1">
          {thumb.overflow && (
            <>
              <div className="absolute inset-0 rounded-full bg-border/15" />
              <div
                aria-hidden
                className="absolute h-full rounded-full bg-border/50 hover:bg-border/70 cursor-grab active:cursor-grabbing"
                style={{ width: `${thumb.width}%`, left: `${thumb.left}%` }}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
              />
            </>
          )}
        </div>
      </div>
      <div ref={trackRef} onScroll={measure} onWheel={onWheel} className="no-scrollbar flex flex-nowrap items-end gap-2 overflow-x-auto pt-0.5">
        {children}
      </div>
    </section>
  );
}
