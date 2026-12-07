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
