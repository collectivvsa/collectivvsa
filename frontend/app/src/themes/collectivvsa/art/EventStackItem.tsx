// One card of the dashboard's event stack: folded, a strip rolled up along its lower edge and laid over the
// next one; it unrolls downward when opened and rolls back up when it folds.
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { StackFoldShown } from '../../../features/eventStack/stackFold';
import type { EventStackItemProps } from '../../art';
import { PaperRoll } from './PaperRoll';

const ROLL = 22;
const CLOSE_GAP = 6;
const CARD_GAP = 20;
const OPEN_MS = 480;
const VANISH_MS = 220;
const FORM_MS = 200;
const FOLD_MS = 460;
const FOLD_DELAY_MS = 120;
const EASE_OPEN = 'cubic-bezier(.25,.8,.25,1)';
const EASE_FOLD = 'cubic-bezier(.45,0,.2,1)';
const SPARE = 24;
const SHADOW = 8;
const clip = (bottom: number) => `inset(-${SPARE}px -${SPARE}px ${bottom}px -${SPARE}px)`;

function mayAnimate(el: HTMLElement): boolean {
  if (typeof el.animate !== 'function') return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const rect = el.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
}

function openGap(frame: HTMLElement): number {
  const loose = frame.offsetHeight;
  frame.style.display = 'flow-root';
  const held = frame.offsetHeight;
  frame.style.display = '';
  return Math.max(0, held - loose);
}

export function EventStackItem({ folded, beforeFolded, position, onOpen, children }: EventStackItemProps) {
  const frame = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [drawnFolded, setDrawnFolded] = useState(folded);
  if (!folded && drawnFolded) setDrawnFolded(false);
  const [rollAt, setRollAt] = useState<number | null>(null);
  const gap = beforeFolded ? CLOSE_GAP : CARD_GAP;
  const stripHeight = useRef(0);
  const last = useRef({ folded, gap });
  const running = useRef<Animation[]>([]);
  const frameRequest = useRef<number | null>(null);
  const rollPlan = useRef<((roll: HTMLElement) => void) | null>(null);

  useLayoutEffect(() => {
    if (drawnFolded && frame.current) stripHeight.current = frame.current.offsetHeight;
  });

  useLayoutEffect(() => {
    const was = last.current;
    last.current = { folded, gap };
    const box = frame.current;
    if (!box) return;
    const stop = () => {
      for (const animation of running.current) animation.cancel();
      running.current = [];
      rollPlan.current = null;
      if (frameRequest.current !== null) cancelAnimationFrame(frameRequest.current);
      frameRequest.current = null;
      box.style.marginBottom = '';
      if (sheet.current) sheet.current.style.clipPath = '';
    };
    const quiet = () => {};
    const clock = (duration: number, delay: number, easing: string) => {
      const timing = box.animate([], { duration, delay, easing, fill: 'both' });
      running.current.push(timing);
      return {
        progress: () => {
          const progress = timing.effect?.getComputedTiming().progress;
          return typeof progress === 'number' ? progress : timing.playState === 'finished' ? 1 : 0;
        },
        done: timing.finished,
      };
    };
    const follow = (place: () => void) => {
      place();
      if (typeof requestAnimationFrame !== 'function') return;
      const tick = () => {
        place();
        frameRequest.current = requestAnimationFrame(tick);
      };
      frameRequest.current = requestAnimationFrame(tick);
    };
    const placeEdge = (cardHeight: number, cardGap: number, shown: number, gapNow: number) => {
      box.style.marginBottom = `${shown + gapNow - cardHeight - cardGap}px`;
      if (sheet.current) sheet.current.style.clipPath = clip(cardHeight - shown - SHADOW);
      const roll = box.querySelector<HTMLElement>('[data-paper-roll="moving"]');
      if (roll) roll.style.top = `${shown}px`;
    };
    if (was.folded && !folded) {
      stop();
      const h0 = stripHeight.current;
      if (!h0 || !sheet.current || !mayAnimate(box)) return;
      const cardGap = openGap(box);
      const at = clock(OPEN_MS, 0, EASE_OPEN);
      follow(() => {
        const p = at.progress();
        const h1 = box.offsetHeight;
        placeEdge(h1, cardGap, h0 + p * (h1 - h0), was.gap + p * (cardGap - was.gap));
      });
      rollPlan.current = (roll) => {
        const gone = roll.animate([{ height: `${ROLL}px` }, { height: '0px' }], {
          duration: VANISH_MS,
          delay: OPEN_MS * 0.82,
          easing: 'cubic-bezier(.5,0,.75,1)',
          fill: 'forwards',
        });
        running.current.push(gone);
        gone.finished.then(() => {
          stop();
          setRollAt(null);
        }, quiet);
      };
      setRollAt(h0);
    } else if (!was.folded && folded) {
      stop();
      const h0 = stripHeight.current;
      if (drawnFolded) return;
      if (!h0 || !sheet.current || !mayAnimate(box)) {
        setDrawnFolded(true);
        return;
      }
      const cardGap = openGap(box);
      const at = clock(FOLD_MS, FOLD_DELAY_MS, EASE_FOLD);
      follow(() => {
        const p = at.progress();
        const h1 = box.offsetHeight;
        placeEdge(h1, cardGap, h1 - p * (h1 - h0), cardGap + p * (gap - cardGap));
      });
      rollPlan.current = (roll) => {
        running.current.push(roll.animate([{ height: '0px' }, { height: `${ROLL}px` }], { duration: FORM_MS, easing: EASE_OPEN }));
      };
      at.done.then(() => {
        flushSync(() => {
          setDrawnFolded(true);
          setRollAt(null);
        });
        stop();
      }, quiet);
      setRollAt(box.offsetHeight);
    } else if (folded && drawnFolded && was.gap !== gap && mayAnimate(box)) {
      const grows = gap > was.gap;
      running.current.push(
        box.animate(
          [{ marginBottom: `${was.gap}px` }, { marginBottom: `${gap}px` }],
          grows ? { duration: OPEN_MS, easing: EASE_OPEN } : { duration: FOLD_MS, delay: FOLD_DELAY_MS, easing: EASE_FOLD, fill: 'backwards' },
        ),
      );
    }
  }, [folded, gap, drawnFolded]);

  useLayoutEffect(() => {
    const plan = rollPlan.current;
    const roll = frame.current?.querySelector<HTMLElement>('[data-paper-roll="moving"]');
    if (rollAt === null || !plan || !roll) return;
    rollPlan.current = null;
    plan(roll);
  }, [rollAt]);

  useLayoutEffect(
    () => () => {
      for (const animation of running.current) animation.cancel();
      if (frameRequest.current !== null) cancelAnimationFrame(frameRequest.current);
    },
    [],
  );

  if (drawnFolded) {
    return (
      <div ref={frame} data-stack-frame="" className={`relative ${beforeFolded ? 'mb-1.5' : 'mb-5'}`}>
        <button
          type="button"
          onClick={onOpen}
          aria-expanded={false}
          data-testid="event-stack-strip"
          style={{ '--stack-z': 50 - position } as CSSProperties}
          className="event-stack-strip relative block w-full cursor-pointer rounded-md border-2 border-border bg-surface px-4 py-3 text-left text-text shadow-lg"
        >
          {children}
          <PaperRoll full={ROLL} className="event-stack-roll" />
        </button>
      </div>
    );
  }
  return (
    <div ref={frame} data-stack-frame="" className="relative">
      <div ref={sheet}>
        <StackFoldShown folded={false}>{children}</StackFoldShown>
      </div>
      {rollAt !== null && <PaperRoll moving full={ROLL} className="event-stack-roll-moving" style={{ top: rollAt }} />}
    </div>
  );
}
