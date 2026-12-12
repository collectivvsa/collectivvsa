// On the demo page only: any message that would show the demo's "not recorded" answer, and a screen's own
// "couldn't ... try again" line shown just after one, shows "This part isn't in the demo." instead.
import i18next from 'i18next';
import { DEMO_MISS_CODE, DEMO_MISS_EVENT } from './missEvent';

const CODE = DEMO_MISS_CODE;
const NAME = 'cvaNotInDemo';

export const MISS_WINDOW_MS = 1_500;
export const MISS_HOLD_MS = 5 * 60_000;

const FAILED = /\b(couldn[’']?t|could not|didn[’']?t go through|did not go through|went wrong|try again)\b/i;

let lastMissAt = Number.NEGATIVE_INFINITY;
const held = new Map<string, number>();

const keyOf = (key: unknown): string | null => (typeof key === 'string' ? key : Array.isArray(key) && typeof key[0] === 'string' ? key[0] : null);

function causedByGap(key: string | null): boolean {
  if (!key || key === 'errors.notInDemo' || !/error/i.test(key.split('.').at(-1) ?? '')) return false;
  const now = performance.now();
  const until = held.get(key);
  if (until !== undefined && now < until) return true;
  if (now - lastMissAt > MISS_WINDOW_MS) return false;
  const english = i18next.getResource('en', 'translation', key);
  if (typeof english !== 'string' || !FAILED.test(english)) return false;
  held.set(key, now + MISS_HOLD_MS);
  return true;
}

export function installNotInDemoMessage(): void {
  i18next.use({
    type: 'postProcessor',
    name: NAME,
    process: (value: string, key: unknown) => {
      if (typeof value !== 'string') return value;
      return value.includes(CODE) || causedByGap(keyOf(key)) ? i18next.t('errors.notInDemo') : value;
    },
  });
  const current = i18next.options.postProcess;
  const list = Array.isArray(current) ? current : typeof current === 'string' ? [current] : [];
  if (!list.includes(NAME)) {
    i18next.options.postProcess = [...list, NAME];
    window.addEventListener(DEMO_MISS_EVENT, () => {
      lastMissAt = performance.now();
    });
  }
}
