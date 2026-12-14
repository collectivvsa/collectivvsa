// Keeps the reader's place when a card above a dashboard's tabs appears or goes while they read below them.
import { useEffect, useState } from 'react';

export function useHoldPlaceBelow(): { pageRef: (el: HTMLElement | null) => void; stripRef: (el: HTMLElement | null) => void } {
  const [page, setPage] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!page || !strip || typeof ResizeObserver === 'undefined') return;
    let last = strip.getBoundingClientRect().top;
    const note = () => {
      last = strip.getBoundingClientRect().top;
    };
    const observer = new ResizeObserver(() => {
      const moved = strip.getBoundingClientRect().top - last;
      if (last < 0 && Math.abs(moved) >= 1 && document.body.style.position !== 'fixed') window.scrollBy(0, moved);
      note();
    });
    observer.observe(page);
    window.addEventListener('scroll', note, { passive: true });
    window.addEventListener('resize', note);
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', note);
      window.removeEventListener('resize', note);
    };
  }, [page, strip]);
  return { pageRef: setPage, stripRef: setStrip };
}
