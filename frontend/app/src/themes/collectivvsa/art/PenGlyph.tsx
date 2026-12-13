// The small drawn pencil at the corner of the places where you write.

function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const W = 26;
const H = 260;
const TAPER_LEN = 50;
const ERASER_H = 30;
const FERRULE_H = 16;
const BODY_TOP = ERASER_H + FERRULE_H;
const BODY_BOTTOM = H - TAPER_LEN;

function pencilOutline(seed: number, jitter: number): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  const pts: Array<[number, number]> = [
    [0, 0],
    [W, 0],
    [W, BODY_BOTTOM],
    [W / 2, H],
    [0, BODY_BOTTOM],
  ];
  let d = `M ${pts[0][0] + j()},${pts[0][1] + j()} `;
  for (let i = 1; i < pts.length; i += 1) d += `L ${pts[i][0] + j()},${pts[i][1] + j()} `;
  return d + 'Z';
}

export function PenGlyph({ className = 'h-14 w-auto' }: { className?: string }) {
  const tip = `M ${W * 0.36},${H - 10} L ${W * 0.64},${H - 10} L ${W / 2},${H} Z`;

  const woodRnd = mulberry32(50);
  const wood = `M ${0 + (woodRnd() - 0.5)},${BODY_BOTTOM} L ${W + (woodRnd() - 0.5)},${BODY_BOTTOM} L ${W / 2},${H} Z`;

  const facetRnd = mulberry32(55);
  const facets = [W * 0.32, W * 0.68].map(
    (fx) => `M ${fx + (facetRnd() - 0.5)},${BODY_TOP + 6} L ${fx + (facetRnd() - 0.5) * 2},${BODY_BOTTOM - 6}`,
  );

  const ferruleRnd = mulberry32(58);
  const ridges = [ERASER_H + 5, ERASER_H + 11].map(
    (ly) => `M ${0 + (ferruleRnd() - 0.5)},${ly} L ${W + (ferruleRnd() - 0.5)},${ly}`,
  );

  const divisions = [ERASER_H, BODY_TOP, BODY_BOTTOM].map((ly, i) => {
    const dr = mulberry32(60 + i);
    return `M ${0 + (dr() - 0.5)},${ly + (dr() - 0.5)} L ${W + (dr() - 0.5)},${ly + (dr() - 0.5)}`;
  });

  return (
    <svg viewBox="0 0 110 300" className={className} fill="none" aria-hidden="true">
      <g transform="translate(42,10) rotate(12, 13, 130)">
        <path d={pencilOutline(1, 1.6)} transform="translate(5,5)" fill="var(--color-border)" />

        <path d={tip} fill="#2a2a2a" />
        <path d={wood} fill="#d9b36c" />
        <path d={tip} fill="#2a2a2a" />
        <rect x={0} y={BODY_TOP} width={W} height={BODY_BOTTOM - BODY_TOP} fill="var(--color-gold)" />
        <rect x={0} y={ERASER_H} width={W} height={FERRULE_H} fill="#9aa0a6" />
        <rect x={0} y={0} width={W} height={ERASER_H} fill="var(--color-red)" />

        {facets.map((d, i) => (
          <path key={`facet-${i}`} d={d} fill="none" stroke="var(--color-border)" strokeWidth={1} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {ridges.map((d, i) => (
          <path key={`ridge-${i}`} d={d} fill="none" stroke="var(--color-border)" strokeWidth={1} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {divisions.map((d, i) => (
          <path key={`div-${i}`} d={d} fill="none" stroke="var(--color-border)" strokeWidth={1.1} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        ))}

        <path d={pencilOutline(2, 1.8)} transform="translate(0.6,0.5)" fill="none" stroke="var(--color-border)" strokeWidth={1.3} opacity={0.35} strokeLinejoin="round" strokeLinecap="round" />
        <path d={pencilOutline(3, 1.3)} fill="none" stroke="var(--color-border)" strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
      </g>
    </svg>
  );
}
