// The privacy page's diagrams, on encryption and on the website's public code, drawn from their data with
// their words placed on them.
import { useEffect, useState, type CSSProperties } from 'react';
import type { EncryptionDiagramCopy, EncryptionDiagramData, EncryptionDiagramDrawing, EncryptionDiagramLabel, EncryptionDiagramProps } from '../../art';
import { ENCRYPTION_DIAGRAM_HEIGHTS, ENCRYPTION_DIAGRAM_NARROW_VIEWBOX } from './encryptionDiagramSizes';
import './encryptionDiagram.css';

const STYLE: Record<EncryptionDiagramLabel['c'], CSSProperties> = {
  cap: { fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 22, fill: 'var(--color-text)' },
  sub: { fontFamily: 'var(--font-body)', fontWeight: 500, fontSize: 17, fill: 'var(--color-muted)' },
  name: { fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 18, fill: 'var(--color-muted)', letterSpacing: '0.02em' },
  sub2: { fontFamily: 'var(--font-body)', fontWeight: 500, fontSize: 15, fill: 'var(--color-muted)' },
  tag: { fontFamily: 'var(--font-body)', fontWeight: 700, fontSize: 14, fill: 'var(--color-teal)', letterSpacing: '0.1em' },
};

export function diagramWord(copy: EncryptionDiagramCopy, key: string): string {
  const [kind, a, b] = key.split('.');
  if (kind === 'steps') {
    const step = copy.steps[Number(a)];
    return (b === 'title' ? step?.title : step?.note) ?? '';
  }
  return copy.words[a ?? ''] ?? '';
}

export function EncryptionDiagram({ which, copy }: EncryptionDiagramProps) {
  const [data, setData] = useState<EncryptionDiagramData | null>(null);
  useEffect(() => {
    let live = true;
    void import('./encryptionDiagramData').then((m) => {
      if (live) setData(m.ENCRYPTION_DIAGRAMS[which]);
    });
    return () => {
      live = false;
    };
  }, [which]);
  const wideBox = `-30 0 1060 ${ENCRYPTION_DIAGRAM_HEIGHTS[which]}`;
  const drawing = (d: EncryptionDiagramDrawing) => (
    <>
      <g dangerouslySetInnerHTML={{ __html: d.defs + d.shapes }} />
      {d.labels.map((l, i) => (
        <text key={i} x={l.x} y={l.y} textAnchor={l.a} style={STYLE[l.c]}>
          {diagramWord(copy, l.k)}
        </text>
      ))}
    </>
  );
  return (
    <figure className="my-6" data-encryption-diagram={which}>
      <svg viewBox={wideBox} aria-hidden="true" className="cva-encryption-diagram hidden h-auto w-full sm:block" data-diagram-layout="wide">
        {data && drawing(data)}
      </svg>
      <svg viewBox={ENCRYPTION_DIAGRAM_NARROW_VIEWBOX[which]} aria-hidden="true" className="cva-encryption-diagram block h-auto w-full sm:hidden" data-diagram-layout="narrow">
        {data && drawing(data.narrow)}
      </svg>
      <figcaption className="mx-auto mt-2 max-w-[56ch] text-balance text-center text-[14px] leading-relaxed text-muted" data-diagram-caption>
        {copy.caption}
      </figcaption>
    </figure>
  );
}
