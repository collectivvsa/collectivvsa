// Draws the emblem an organizer or co-organizer chose for themselves, in the active theme. A stored value
// that is not a known emblem draws nothing.
import type { CSSProperties } from 'react';
import { useActiveTheme } from '../themes/store';
import { parseEmblem } from './emblemKeys';

export * from './emblemKeys';

export function Emblem({
  emblem,
  size,
  className,
  style,
}: {
  emblem: string | null | undefined;
  size?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const { art } = useActiveTheme();
  const parsed = parseEmblem(emblem);
  if (!parsed) return null;
  return <art.Emblem emblem={parsed} size={size} className={className} style={style} />;
}
