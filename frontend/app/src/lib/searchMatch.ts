// The search matcher used in the browser: accents and case are ignored, and a hit shows only a short
// window of text around it.

const SNIPPET_RADIUS = 60;

export function normaliseForSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

export function snippetAround(text: string, needle: string): string {
  const at = normaliseForSearch(text).indexOf(normaliseForSearch(needle));
  if (at < 0) return text.slice(0, SNIPPET_RADIUS * 2);
  const from = Math.max(0, at - SNIPPET_RADIUS);
  const to = Math.min(text.length, at + needle.length + SNIPPET_RADIUS);
  return `${from > 0 ? '…' : ''}${text.slice(from, to)}${to < text.length ? '…' : ''}`;
}

export function matchesNeedle(text: string | null, needle: string): boolean {
  return text != null && normaliseForSearch(text).includes(normaliseForSearch(needle));
}
