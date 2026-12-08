// The merging and comparing behind document suggestions, done on this device: a suggestion is moved onto
// the current text with a line-based three-way merge, and shown as a word-level diff.
import { diffArrays, diffWords, type Change } from 'diff';
import { diff3Merge } from 'node-diff3';

export type DiffPart = Change;

// Where both sides replaced the same lines with different text, the result carries conflict markers for a
// person to resolve. Otherwise the lines of both sides are kept.
export function threeWayMerge(base: string, proposed: string, current: string): { merged: string; conflict: boolean } {
  const regions = diff3Merge(current.split('\n'), base.split('\n'), proposed.split('\n'));
  const out: string[] = [];
  let conflict = false;
  for (const region of regions) {
    if ('ok' in region) {
      out.push(...region.ok);
      continue;
    }
    const { a, o, b } = region.conflict;
    const parts = diffArrays(a, b);
    const shareNoLine = !parts.some((p) => !p.added && !p.removed && p.value.length > 0);
    if (shareNoLine && o.length > 0) {
      conflict = true;
      out.push('<<<<<<<', ...a, '=======', ...b, '>>>>>>>');
    } else {
      out.push(...parts.flatMap((p) => p.value));
    }
  }
  return { merged: out.join('\n'), conflict };
}

export function computeDiff(current: string, proposed: string): DiffPart[] {
  return diffWords(current, proposed);
}

export function changeCount(parts: DiffPart[]): number {
  return parts.filter((p) => p.added || p.removed).length;
}

export function mergeDiff(parts: DiffPart[], decisions: Record<number, boolean>): string {
  let out = '';
  let changeIdx = 0;
  for (const p of parts) {
    if (!p.added && !p.removed) {
      out += p.value;
      continue;
    }
    const accepted = decisions[changeIdx] ?? true;
    if (p.added) {
      if (accepted) out += p.value;
    } else if (!accepted) {
      out += p.value;
    }
    changeIdx++;
  }
  return out;
}
