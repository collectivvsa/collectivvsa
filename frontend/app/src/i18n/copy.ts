// Shows wording the server chose for the Data tab in the reader's own language. Only keys under the Data
// tab's prefix are translated, so a member's own text is shown exactly as it is.
import type { TFunction } from 'i18next';
import { formatDateTime } from './dates';

export const KEY_PREFIX = 'data.inv.';

import type { Copy } from './copyTypes';
export type { Copy, CopyRef } from './copyTypes';

export function renderCopy(t: TFunction, copy: Copy): string {
  const refs = Array.isArray(copy) ? copy : [copy];
  return refs
    .map((ref) => {
      if (typeof ref !== 'string') return t(ref.key, resolveParams(t, ref.params));
      return ref.startsWith(KEY_PREFIX) ? t(ref) : ref;
    })
    .join(' ');
}

// A record's header names who and what kind in the reader's language, and when, in the reader's own date
// format. Any other value is shown exactly as the server sent it.
const KEY_PARAMS = ['who', 'kind'] as const;
const WHEN_FORMAT: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };

function resolveParams(t: TFunction, params: Record<string, string | number>): Record<string, string | number> {
  const out = { ...params };
  for (const name of KEY_PARAMS) {
    const value = out[name];
    if (typeof value === 'string' && value.startsWith(KEY_PREFIX)) out[name] = t(value);
  }
  const when = out.when;
  if (typeof when === 'string' && !Number.isNaN(Date.parse(when))) out.when = formatDateTime(when, WHEN_FORMAT);
  return out;
}
