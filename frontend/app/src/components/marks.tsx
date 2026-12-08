// The small marks used across the screens, drawn by the active theme. Decorative.
import type { CSSProperties } from 'react';
import { getActiveTheme, useActiveTheme } from '../themes/store';

export const MARK_NAMES = [
  'anchor', 'login', 'logout', 'replyArrow', 'forwardArrow', 'chevronEndUp', 'chevronEndDown', 'search', 'info',
  'printer', 'edit', 'download', 'trash', 'send', 'warning', 'check', 'close', 'link', 'key1', 'keyQuatrefoil', 'lock', 'lockOpen',
  'shieldCheck', 'copy', 'file', 'clip', 'picture', 'qr', 'refresh', 'share', 'heart', 'fingerprint', 'chart', 'clock',
  'eyeOff', 'userPlusHat', 'hand', 'shredder', 'userMinusHat', 'hourglass', 'chevronRight', 'arrowDown', 'arrowLeft',
  'chevronLeft', 'chevronDown', 'scale', 'chevronUp',
] as const;

export type MarkName = (typeof MARK_NAMES)[number];

export interface MarkProps {
  name: MarkName;
  className?: string;
  fill?: string;
  ink?: string;
  shadow?: string;
  accent?: string;
  style?: CSSProperties;
  hollow?: boolean;
}

export function markFrame(name: MarkName): { readonly w: number; readonly h: number } {
  return getActiveTheme().markFrame(name);
}

export function Mark(props: MarkProps) {
  const { Mark: Draw } = useActiveTheme();
  return <Draw {...props} />;
}
