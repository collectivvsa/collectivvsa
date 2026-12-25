// Helpers for moving through reply threads on screen: whether a post's time lies outside the loaded posts,
// and taking the reader to a post with a brief highlight. Visual only.
import { landOnElement } from '../../lib/landOnElement';

import { formatDateTime } from '../../i18n/dates';

export const COLLAPSE_AFTER_MS = 3000;

export function getScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const oy = getComputedStyle(node).overflowY;
    if (oy === 'auto' || oy === 'scroll') return node;
    node = node.parentElement;
  }
  return null;
}

export function outsideLoadedRange(anchor: HTMLElement | null, createdAt: string): boolean {
  const log = getScrollParent(anchor);
  const rows = log ? Array.from(log.querySelectorAll<HTMLElement>('[data-seen-at]')) : [];
  const oldest = rows[0]?.dataset.seenAt;
  const newest = rows[rows.length - 1]?.dataset.seenAt;
  if (!oldest || !newest) return false;
  return createdAt < oldest || createdAt > newest;
}

export function shortWhen(iso: string): string {
  return formatDateTime(iso, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export const JUMP_FLASH_MS = 3000;

const SETTLE_FRAMES = 3;
const SETTLE_MAX_FRAMES = 240;

export function landOnPost(postId: string): boolean {
  const el = typeof document !== 'undefined' ? document.getElementById(`post-${postId}`) : null;
  if (!el) return false;
  landOnElement(el, () => whenSettled(el, () => flashPost(el)));
  return true;
}

export function jumpToPost(postId: string, anchorPrefix = 'post'): boolean {
  const el = typeof document !== 'undefined' ? document.getElementById(`${anchorPrefix}-${postId}`) : null;
  if (!el) return false;
  try {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
  }
  whenSettled(el, () => flashPost(el));
  return true;
}

export function showOwnPost(postId: string): boolean {
  const el = typeof document !== 'undefined' ? document.getElementById(`post-${postId}`) : null;
  if (!el) return false;
  revealOwnMessage(el);
  return true;
}

export const OWN_MESSAGE_ROOM = { top: '16px', bottom: '16px' };

export function revealOwnMessage(el: HTMLElement): void {
  el.style.scrollMarginTop = OWN_MESSAGE_ROOM.top;
  el.style.scrollMarginBottom = OWN_MESSAGE_ROOM.bottom;
  const reveal = () => {
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch {
    }
  };
  reveal();
  whenSettled(el, () => {
    reveal();
    whenSettled(el, () => flashPost(el));
  });
}

export function flashWhenSettled(el: HTMLElement): void {
  whenSettled(el, () => flashPost(el));
}

function whenSettled(el: HTMLElement, then: () => void): void {
  let fired = false;
  const once = () => {
    if (fired) return;
    fired = true;
    then();
  };
  if (typeof requestAnimationFrame !== 'function') {
    once();
    return;
  }
  let last = Number.NaN;
  let still = 0;
  let frames = 0;
  let framesAtDeadline = 0;
  const deadline = () => {
    if (fired || !el.isConnected) return;
    if (frames > framesAtDeadline) {
      framesAtDeadline = frames;
      setTimeout(deadline, 500);
      return;
    }
    once();
  };
  setTimeout(deadline, 500);
  const tick = () => {
    if (!el.isConnected) return;
    const top = el.getBoundingClientRect().top;
    still = Math.abs(top - last) < 0.5 ? still + 1 : 0;
    last = top;
    frames += 1;
    if (still >= SETTLE_FRAMES || frames >= SETTLE_MAX_FRAMES) {
      once();
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const flashTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function flashPost(wrapper: HTMLElement): void {
  const note = wrapper.querySelector<HTMLElement>('[data-post-kind]') ?? wrapper;
  const pending = flashTimers.get(note);
  if (pending) clearTimeout(pending);
  note.classList.remove('post-jump-flash');
  const start = () => {
    note.classList.add('post-jump-flash');
    flashTimers.set(
      note,
      setTimeout(() => {
        note.classList.remove('post-jump-flash');
        flashTimers.delete(note);
      }, JUMP_FLASH_MS),
    );
    if (!note.isConnected) {
      const pendingNow = flashTimers.get(note);
      if (pendingNow) clearTimeout(pendingNow);
      flashTimers.delete(note);
    }
  };
  let started = false;
  const once = () => {
    if (started) return;
    started = true;
    start();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(once);
  setTimeout(once, 32);
}
