// The megaphone drawn at the corner of the strike card.
const VIEW_BOX = '89 -41 303 340';

const INK = 'var(--color-border)';
const BODY = 'var(--color-red)';
const PANEL = 'var(--color-bg)';
const BELL_DEEP = '#b8b8b8';

function mulberry32(a: number): () => number {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jitteredEllipse(rx: number, ry: number, seed: number, jitter = 1): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  return (
    `M ${-rx + j()},${j()} A ${rx},${ry} 0 1 0 ${rx + j()},${j()} ` +
    `A ${rx},${ry} 0 1 0 ${-rx + j()},${j()} Z`
  );
}

function megaphoneOutline(seed: number, jitter: number): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  const backX = 50,
    frontX = 232;
  const backTopY = 96,
    backBotY = 138;
  const frontTopY = 18,
    frontBotY = 212;
  return (
    `M ${backX + j()},${backTopY + j()} ` +
    `Q ${(backX + frontX) / 2 + j()},${backTopY - 16 + j()} ${frontX + j()},${frontTopY + j()} ` +
    `L ${frontX + j()},${frontBotY + j()} ` +
    `Q ${(backX + frontX) / 2 + j()},${backBotY + 16 + j()} ${backX + j()},${backBotY + j()} ` +
    `Z`
  );
}

const bellCX = 236,
  bellCY = 115;
const stickW = 16,
  stickH = 62;
const stripeD = 'M 50,96 L 114,81 L 114,152 L 50,138 Z';
const rayAngles = [-48, -18, 18, 48];

export function StrikeMegaphone({ className = '' }: { className?: string }) {
  return (
    <svg viewBox={VIEW_BOX} className={`h-auto w-full overflow-visible ${className}`} aria-hidden="true">
      <g transform="rotate(-45, 236, 115)">
        <g fill={INK} transform="translate(8,20)">
          <path d={megaphoneOutline(3, 0.4)} />
          <path d={`M 78,140 L ${78 + 16},140 L ${78 + 16},${140 + 62} L 78,${140 + 62} Z`} />
          <path d={jitteredEllipse(38, 100, 61, 0.5)} transform={`translate(${bellCX},${bellCY})`} />
        </g>

        <g>
          <path d={megaphoneOutline(3, 0.4)} fill={BODY} />
          <path d={stripeD} fill={PANEL} />
          <path d={stripeD} fill="none" stroke={INK} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
          <path d={megaphoneOutline(3, 0.4)} fill="none" stroke={INK} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
        </g>

        <path d={jitteredEllipse(38, 100, 61, 0.5)} transform={`translate(${bellCX},${bellCY})`} fill={BODY} stroke={INK} strokeWidth={4} />
        <path d={jitteredEllipse(26, 82, 62, 0.5)} transform={`translate(${bellCX + 4},${bellCY})`} fill="#d9d9d9" stroke={INK} strokeWidth={3} />
        <path d={jitteredEllipse(18, 58, 63, 0.5)} transform={`translate(${bellCX + 7},${bellCY})`} fill="none" stroke={INK} strokeWidth={2} opacity={0.6} />
        <path d={jitteredEllipse(10, 34, 64, 0.4)} transform={`translate(${bellCX + 10},${bellCY})`} fill={BELL_DEEP} stroke={INK} strokeWidth={2} opacity={0.8} />

        <g transform="translate(78,140)">
          <path d={`M 0,0 L 0,${stickH} L ${stickW},${stickH} L ${stickW},0`} fill={PANEL} stroke={INK} strokeWidth={3.5} />
        </g>

        {rayAngles.map((angleDeg) => {
          const angle = (angleDeg * Math.PI) / 180;
          const startR = 88,
            endR = 150;
          const sx = bellCX + Math.cos(angle) * startR,
            sy = bellCY + Math.sin(angle) * startR;
          const ex = bellCX + Math.cos(angle) * endR,
            ey = bellCY + Math.sin(angle) * endR;
          return <path key={angleDeg} d={`M ${sx},${sy} L ${ex},${ey}`} stroke={INK} strokeWidth={13} strokeLinecap="round" />;
        })}
      </g>
    </svg>
  );
}
