// The mark on the badges of the organizers: a shape and a color, each from a fixed list. Every organizer
// and co-organizer carries one, a lemon star until they choose another.
export const ORGANIZER_EMBLEMS = [
  'fist',
  'megaphone',
  'sign',
  'flag',
  'shield',
  'rose',
  'star',
  'sun',
  'bulb',
  'arrow',
] as const;

export type OrganizerEmblem = (typeof ORGANIZER_EMBLEMS)[number];

export const EMBLEM_COLORS = ['blue', 'cyan', 'lemon', 'lime', 'magenta', 'orange', 'red', 'scarlet', 'violet'] as const;

export type EmblemColor = (typeof EMBLEM_COLORS)[number];

export const DEFAULT_EMBLEM: OrganizerEmblem = 'star';
export const DEFAULT_EMBLEM_COLOR: EmblemColor = 'lemon';

export function formatEmblem(shape: OrganizerEmblem, color: EmblemColor): string {
  return `${shape}:${color}`;
}

export interface ParsedEmblem {
  shape: OrganizerEmblem;
  color: EmblemColor;
}

export function parseEmblem(stored: string | null | undefined): ParsedEmblem | null {
  if (!stored) return null;
  const [shapePart, colorPart] = stored.split(':');
  if (!shapePart || !(ORGANIZER_EMBLEMS as readonly string[]).includes(shapePart)) return null;
  const color = (EMBLEM_COLORS as readonly string[]).includes(colorPart ?? '')
    ? (colorPart as EmblemColor)
    : DEFAULT_EMBLEM_COLOR;
  return { shape: shapePart as OrganizerEmblem, color };
}

// A mark is saved only when both its shape and its color are on the lists, so no other color can be put
// on a badge.
export function isValidEmblem(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const [shape, color] = value.split(':');
  return (
    (ORGANIZER_EMBLEMS as readonly string[]).includes(shape ?? '') &&
    (EMBLEM_COLORS as readonly string[]).includes(color ?? '')
  );
}
