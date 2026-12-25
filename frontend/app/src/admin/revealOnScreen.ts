// Brings what the operator just opened into view when it is off screen, as on a phone, where the console
// puts each list above the item it opens. Visual only.
import type { RefObject } from 'react';

type Target = RefObject<HTMLElement | null>;

function afterPaint(run: () => void): void {
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    run();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(once);
  setTimeout(once, 60);
}

function scrollToIt(el: HTMLElement, block: ScrollLogicalPosition): void {
  try {
    el.scrollIntoView({ behavior: 'smooth', block });
  } catch {
  }
}

function viewportHeight(): number {
  return window.innerHeight || document.documentElement.clientHeight;
}

export function revealOpenedItem(item: Target, list: Target): void {
  afterPaint(() => {
    const el = item.current;
    if (!el?.isConnected) return;
    const box = el.getBoundingClientRect();
    const listBox = list.current?.getBoundingClientRect();
    const stacked = !listBox || box.top >= listBox.bottom - 1;
    if (box.top >= 0 && (!stacked || box.top <= viewportHeight() / 2)) return;
    scrollToIt(el, 'start');
  });
}

export function scrollToSection(headingId: string): void {
  const el = document.getElementById(headingId);
  if (!el) return;
  el.focus({ preventScroll: true });
  scrollToIt(el, 'start');
}

export function revealIfOffScreen(target: Target): void {
  afterPaint(() => {
    const el = target.current;
    if (!el?.isConnected) return;
    const box = el.getBoundingClientRect();
    if (box.top >= 0 && box.bottom <= viewportHeight()) return;
    scrollToIt(el, 'nearest');
  });
}
