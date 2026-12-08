// The size and placement of the mark that titles a card. Layout arithmetic only.
import type { NoteMarkName } from './noteMarks';

export const CARD_MARK_NAMES = [
  'personHat',
  'personHatOff',
  'bellDot',
  'support',
  'shredder',
  'lock',
  'bell',
  'gear',
  'userMinusHat',
  'flyer',
  'book',
  'fist',
  'groupHat',
  'safe',
  'userCheckHat',
  'doorEnter',
  'factory',
  'contract',
  'printer',
  'chart',
  'ladder',
  'grid',
  'tally',
  'folder',
  'thermometer',
  'picture',
  'handshake',
  'blackboard',
] as const satisfies readonly NoteMarkName[];

export type CardMarkName = (typeof CARD_MARK_NAMES)[number];

export type CardMarkBands = Readonly<Record<CardMarkName, number>>;

const MEASURED_AT = 80;

const SIZE = 80;

const GAP = 4;

export function cardMarkOffset(band: number): number {
  const above = band * (SIZE / MEASURED_AT);
  return -Math.round(above - GAP);
}

export function cardMark(name: CardMarkName): { size: number; card: CardMarkName } {
  return { size: SIZE, card: name };
}
