// Places the category mark under a post's author avatar in the feed. Layout arithmetic only.
import type { NoteMarkName } from './noteMarks';

export const FEED_MARK_NAMES = [
  'bubble',
  'micHand',
  'ballot',
  'chart',
  'pin',
  'flag',
  'tally',
  'reply',
  'briefcase',
  'thumbUp',
  'hand',
] as const satisfies readonly NoteMarkName[];

export type FeedMarkName = (typeof FEED_MARK_NAMES)[number];

export interface FeedMarkGeometry {
  readonly frame: number;
  readonly inkTop: Readonly<Partial<Record<FeedMarkName, number>>>;
  readonly inkBottom: Readonly<Partial<Record<FeedMarkName, number>>>;
}

export const FEED_MARK_SLOT = 42;

const INK_BELOW_SLOT_TOP = 1.346;

const MARK_MARGIN_BELOW = 2.8;

export function feedMarkPlacement(geometry: FeedMarkGeometry, name: FeedMarkName): { shift: number; reserve: number } {
  const { frame } = geometry;
  const lowest = Math.max(...Object.values(geometry.inkTop));
  const top = geometry.inkTop[name] ?? lowest;
  const shift = INK_BELOW_SLOT_TOP + (frame - FEED_MARK_SLOT) / 2 - top * frame;
  const reserve = Math.max(
    0,
    (FEED_MARK_SLOT - frame) / 2 + shift + (geometry.inkBottom[name] ?? 1) * frame - FEED_MARK_SLOT + MARK_MARGIN_BELOW,
  );
  return { shift, reserve };
}
