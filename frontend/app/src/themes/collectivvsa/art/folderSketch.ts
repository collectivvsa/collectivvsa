// The folder drawings' shared shapes: a seeded random source, and the jittered rectangle and folder
// outlines.

export function mulberry32(seed: number): () => number {
  let a = seed;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sketchyRect(w: number, h: number, seed: number, jitter = 2.2): string {
  const rnd = mulberry32(seed);
  const r = Math.min(5, h * 0.05);
  const jx = () => (rnd() - 0.5) * jitter;
  const jy = () => (rnd() - 0.5) * jitter;
  return (
    `M ${r + jx()},${jy()} L ${w - r + jx()},${jy()} ` +
    `Q ${w + jx()},${jy()} ${w + jx()},${r + jy()} L ${w + jx()},${h - r + jy()} ` +
    `Q ${w + jx()},${h + jy()} ${w - r + jx()},${h + jy()} L ${r + jx()},${h + jy()} ` +
    `Q ${jx()},${h + jy()} ${jx()},${h - r + jy()} L ${jx()},${r + jy()} ` +
    `Q ${jx()},${jy()} ${r + jx()},${jy()} Z`
  );
}

export function sketchyFolder(w: number, h: number, tabX: number, tabW: number, tabH: number, seed: number, jitter = 2): string {
  const rnd = mulberry32(seed);
  const j = () => (rnd() - 0.5) * jitter;
  const pts: Array<[number, number]> = [
    [0 + j(), h + j()],
    [0 + j(), tabH + j()],
    [tabX + j(), tabH + j()],
    [tabX + j(), 0 + j()],
    [tabX + tabW + j(), 0 + j()],
    [tabX + tabW + j(), tabH + j()],
    [w + j(), tabH + j()],
    [w + j(), h + j()],
  ];
  let d = `M ${pts[0][0]},${pts[0][1]} `;
  for (let i = 1; i < pts.length; i++) d += `L ${pts[i][0]},${pts[i][1]} `;
  return d + 'Z';
}
