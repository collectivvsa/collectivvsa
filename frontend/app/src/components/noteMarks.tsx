// The badge-size marks on notes, cards and feed posts, drawn by the active theme. Decorative.
import type { CSSProperties } from 'react';
import type { CardMarkName } from './cardMark';
import { useActiveTheme } from '../themes/store';

export const NOTE_MARK_NAMES = [
  'rose', 'eyeOff', 'tally', 'fist', 'megaphone', 'key1', 'groupHat', 'hourglass', 'bubble', 'thread', 'userStarHat',
  'userCheckHat', 'micHand', 'reply', 'ballot', 'chart', 'pin', 'bolt', 'check', 'letter', 'faceHat', 'picture',
  'handshake', 'book', 'bellDot', 'support', 'blackboard', 'flyer', 'personHat', 'personHatOff', 'bell', 'safe', 'lock',
  'shredder', 'userMinusHat', 'oneWay', 'gear', 'close', 'heart', 'star', 'edit', 'micHandOff', 'trash', 'report', 'flag',
  'factory', 'contract', 'doorEnter', 'scale', 'briefcase', 'shield', 'printer', 'ladder', 'grid', 'picket', 'folder',
  'thermometer', 'thumbUp', 'hand',
] as const;

export type NoteMarkName = (typeof NOTE_MARK_NAMES)[number];

export const MARK_DETAIL_INK = '#14181c';

export interface NoteMarkProps {
  name: NoteMarkName;
  fill: string;
  detail?: string;
  secondaryFill?: string;
  tertiaryFill?: string;
  quaternaryFill?: string;
  shadow?: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
  card?: CardMarkName;
}

export function NoteMark(props: NoteMarkProps) {
  const { NoteMark: Draw } = useActiveTheme();
  return <Draw {...props} />;
}
