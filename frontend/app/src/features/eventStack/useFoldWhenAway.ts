// Folds the event stack again three seconds after it leaves the screen, keeping what the reader sees in
// place.
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

export const STACK_FOLD_AFTER_MS = 3000;

export function useFoldWhenAway(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  fold: () => void,
  ms: number = STACK_FOLD_AFTER_MS,
): void {
  const foldRef = useRef(fold);
  foldRef.current = fold;
  const bottomBefore = useRef<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!active || !el || typeof IntersectionObserver === 'undefined') return;
    let seen = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clear = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        if (visible) {
          seen = true;
          clear();
          return;
        }
        if (!seen || timer !== null) return;
        timer = setTimeout(() => {
          timer = null;
          if (document.body.style.position === 'fixed') return;
          const rect = el.getBoundingClientRect();
          bottomBefore.current = rect.bottom <= 0 ? rect.bottom : null;
          foldRef.current();
        }, ms);
      },
      { threshold: 0 },
    );
    observer.observe(el);
    return () => {
      clear();
      observer.disconnect();
    };
  }, [ref, active, ms]);

  useLayoutEffect(() => {
    if (active || bottomBefore.current === null) return;
    const el = ref.current;
    const before = bottomBefore.current;
    bottomBefore.current = null;
    if (!el) return;
    const moved = el.getBoundingClientRect().bottom - before;
    if (moved !== 0) window.scrollBy(0, moved);
  }, [ref, active]);
}
