// Shows wording the server chose for the Data tab in the reader's own language. Only keys under the Data
// tab's prefix are translated, so a member's own text is shown exactly as it is.
import type { TFunction } from 'i18next';

export const KEY_PREFIX = 'data.inv.';

export type CopyRef = string | { key: string; params: Record<string, string | number> };
export type Copy = CopyRef | CopyRef[];

export function renderCopy(t: TFunction, copy: Copy): string {
  const refs = Array.isArray(copy) ? copy : [copy];
  return refs
    .map((ref) => {
      if (typeof ref !== 'string') return t(ref.key, ref.params);
      return ref.startsWith(KEY_PREFIX) ? t(ref) : ref;
    })
    .join(' ');
}
