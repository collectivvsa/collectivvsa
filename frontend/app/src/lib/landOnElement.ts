// Scrolls a chosen element into view, then centres it again once the layout has settled.

const CORRECTION_MS = 60;

export type LandingBehavior = 'instant' | 'smooth';

export function centreInView(el: HTMLElement, behavior: LandingBehavior = 'instant'): void {
  try {
    el.scrollIntoView({ block: 'center', behavior });
  } catch {
  }
}

export function landOnElement(
  el: HTMLElement,
  onArrived?: (el: HTMLElement) => void,
  behavior: LandingBehavior = 'instant',
): void {
  centreInView(el, behavior);
  let corrected = false;
  const correct = () => {
    if (corrected || !el.isConnected) return;
    corrected = true;
    centreInView(el, behavior);
    onArrived?.(el);
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(correct);
  setTimeout(correct, CORRECTION_MS);
}
