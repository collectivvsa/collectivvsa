// A short explanation that opens on a tap, a press or a hover. Purely visual.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface TipProps {
  trigger: ReactNode;
  triggerClassName?: string;
  triggerStyle?: CSSProperties;
  wrapClassName?: string;
  triggerLabel?: string;
  triggerTabIndex?: number;
  heading: string;
  lines: string[];
  pressToOpen?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  pressed?: boolean;
}

const PRESS_MS = 450;

const PRESS_SLOP = 8;

export function Tip({
  trigger,
  triggerClassName = '',
  triggerStyle,
  wrapClassName = '',
  triggerLabel,
  triggerTabIndex,
  heading,
  lines,
  pressToOpen = false,
  onPress,
  disabled,
  pressed,
}: TipProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);

  const reveal = () => {
    setHost(wrapRef.current?.closest('dialog') ?? document.body);
    setOpen(true);
  };

  const pressTimer = useRef<number | undefined>(undefined);
  const pressFrom = useRef<{ x: number; y: number } | null>(null);
  const pressHandled = useRef(false);

  const cancelPress = () => {
    if (pressTimer.current !== undefined) clearTimeout(pressTimer.current);
    pressTimer.current = undefined;
    pressFrom.current = null;
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (!pressToOpen || e.pointerType === 'mouse') return;
    cancelPress();
    pressFrom.current = { x: e.clientX, y: e.clientY };
    pressTimer.current = window.setTimeout(() => {
      pressHandled.current = true;
      pressTimer.current = undefined;
      reveal();
    }, PRESS_MS);
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    const from = pressFrom.current;
    if (!from || pressTimer.current === undefined) return;
    if (Math.abs(e.clientX - from.x) > PRESS_SLOP || Math.abs(e.clientY - from.y) > PRESS_SLOP) cancelPress();
  };

  useEffect(() => () => {
    if (pressTimer.current !== undefined) clearTimeout(pressTimer.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const inside = wrapRef.current?.contains(target) || popRef.current?.contains(target);
      if (!inside) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const place = () => {
      const wrap = wrapRef.current;
      const pop = popRef.current;
      if (!wrap || !pop) return;
      const margin = 8;
      const gap = 6;
      const term = wrap.getBoundingClientRect();
      const vv = window.visualViewport;
      const viewLeft = vv ? vv.offsetLeft : 0;
      const viewTop = vv ? vv.offsetTop : 0;
      const vw = vv ? vv.width : window.innerWidth;
      const vh = vv ? vv.height : window.innerHeight;
      const maxWidth = Math.max(0, vw - margin * 2);
      const popW = Math.min(pop.offsetWidth, maxWidth);
      const popH = pop.scrollHeight;
      let left = Math.min(term.left, viewLeft + vw - margin - popW);
      if (left < viewLeft + margin) left = viewLeft + margin;
      const roomBelow = viewTop + vh - term.bottom - gap - margin;
      const roomAbove = term.top - (viewTop + gap + margin);
      let top: number;
      let maxHeight: number;
      if (popH <= roomBelow) {
        top = term.bottom + gap;
        maxHeight = roomBelow;
      } else if (popH <= roomAbove) {
        maxHeight = roomAbove;
        top = term.top - gap - popH;
      } else if (roomBelow >= roomAbove) {
        top = term.bottom + gap;
        maxHeight = roomBelow;
      } else {
        maxHeight = roomAbove;
        top = term.top - gap - roomAbove;
      }
      pop.style.position = 'fixed';
      pop.style.maxWidth = `${maxWidth}px`;
      pop.style.maxHeight = `${maxHeight}px`;
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
      pop.style.visibility = 'visible';

      const landed = pop.getBoundingClientRect();
      if (landed.width > 0 || landed.height > 0) {
        const dx = left - landed.left;
        const dy = top - landed.top;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          pop.style.left = `${left + dx}px`;
          pop.style.top = `${top + dy}px`;
        }
      }

    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', place);
    vv?.addEventListener('scroll', place);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      vv?.removeEventListener('resize', place);
      vv?.removeEventListener('scroll', place);
    };
  }, [open]);

  const popover = (
    <span
      ref={popRef}
      role="tooltip"
      id={id}
      className={`invisible fixed z-[45] block ${
        lines.length ? 'w-[min(34rem,calc(100vw-1rem))]' : 'w-max max-w-[min(34rem,calc(100vw-1rem))]'
      } overflow-y-auto overscroll-contain touch-pan-y rounded-[4px] border-2 border-border bg-surface p-3 text-left shadow-[4px_4px_0_var(--color-border)] normal-case`}
      onMouseEnter={reveal}
    >
      <span className={`block font-display font-bold text-[13px] ${lines.length ? 'mb-1.5' : ''}`}>{heading}</span>
      {lines.length > 0 && (
        <span className="flex flex-col gap-1.5">
          {lines.map((p, i) => (
            <span key={i} className="block text-[12.5px] leading-relaxed text-text/85">
              {p}
            </span>
          ))}
        </span>
      )}
    </span>
  );

  return (
    <span
      ref={wrapRef}
      className={wrapClassName ? `relative inline-block ${wrapClassName}` : 'relative inline-block'}
      onMouseEnter={pressToOpen ? undefined : reveal}
      onMouseLeave={pressToOpen ? undefined : () => setOpen(false)}
      onPointerEnter={pressToOpen ? (e) => e.pointerType === 'mouse' && reveal() : undefined}
      onPointerLeave={
        pressToOpen
          ? (e) => {
              cancelPress();
              if (e.pointerType === 'mouse') setOpen(false);
            }
          : undefined
      }
    >
      <button
        type="button"
        aria-expanded={pressToOpen ? undefined : open}
        aria-pressed={pressed}
        disabled={disabled}
        aria-label={triggerLabel}
        tabIndex={triggerTabIndex}
        aria-describedby={open ? id : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onContextMenu={pressToOpen ? (e) => e.preventDefault() : undefined}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          if (pressToOpen) {
            if (pressHandled.current) {
              pressHandled.current = false;
              return;
            }
            cancelPress();
            onPress?.();
            return;
          }
          reveal();
        }}
        onBlur={() => setOpen(false)}
        className={pressToOpen ? `${triggerClassName} select-none [-webkit-touch-callout:none]` : triggerClassName}
        style={triggerStyle}
      >
        {trigger}
      </button>
      {open && (host ? createPortal(popover, host) : popover)}
    </span>
  );
}
