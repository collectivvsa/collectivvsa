// The folded corner on a feed note that has actions, under the button that opens the note's menu.
import { useId } from 'react';
import type { NoteFoldProps } from '../../art';

export function NoteFold({ kind }: NoteFoldProps) {
  const foldClipId = `dogear-${useId().replace(/:/g, '')}`;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      className="dogear-fold pointer-events-none absolute"
      style={{ top: 0, right: 0, width: '32px', height: '32px' }}
    >
      <clipPath id={foldClipId}>
        <path d="M0 0 L0 32 L32 32 Z" />
      </clipPath>
      <path
        d="M0 0 L0 32 L32 32 Z"
        clipPath={`url(#${foldClipId})`}
        style={{
          fill: `color-mix(in srgb, var(--note-${kind}) var(--fold-mix, 70%), #000)`,
          stroke: 'var(--color-border)',
          strokeWidth: 3,
          strokeLinejoin: 'round',
        }}
      />
    </svg>
  );
}
