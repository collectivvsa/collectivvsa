// Moves to a section of the same page from its list of contents, without adding a step to the browser's
// history.
import type { MouseEvent } from 'react';

export function jumpToSection(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const section = document.getElementById(id);
  if (!section) return;
  event.preventDefault();
  window.history.replaceState(window.history.state, '', `#${id}`);
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  section.tabIndex = -1;
  section.focus({ preventScroll: true });
}
