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
