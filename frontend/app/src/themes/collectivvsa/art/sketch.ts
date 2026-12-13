// The drawings' shared shapes: a seeded random source, a jittered rectangle, a seed for each subject and
// a text fitter.

export function mulberry32(a: number) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sketchyRect(w: number, h: number, seed: number, jitter = 2): string {
  const rnd = mulberry32(seed);
  const r = Math.min(6, h * 0.06);
  const jx = () => (rnd() - 0.5) * jitter;
  const jy = () => (rnd() - 0.5) * jitter;
  const x0 = r + jx();
  const y0 = jy();
  let d = '';
  d += `M ${x0},${y0} `;
  d += `L ${w - r + jx()},${jy()} `;
  d += `Q ${w + jx()},${jy()} ${w + jx()},${r + jy()} `;
  d += `L ${w + jx()},${h - r + jy()} `;
  d += `Q ${w + jx()},${h + jy()} ${w - r + jx()},${h + jy()} `;
  d += `L ${r + jx()},${h + jy()} `;
  d += `Q ${jx()},${h + jy()} ${jx()},${h - r + jy()} `;
  d += `L ${jx()},${r + jy()} `;
  d += `Q ${jx()},${jy()} ${x0},${y0} `;
  d += 'Z';
  return d;
}

export function seedFor(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function fitFont(text: string, maxW: number, max: number): number {
  return Math.max(9, Math.min(max, maxW / Math.max(1, text.length * 0.6)));
}
