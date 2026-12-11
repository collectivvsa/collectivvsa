// On the demo page only: any message that would show the demo's "not recorded" answer shows "This part
// isn't in the demo." instead, whichever screen it comes from.
import i18next from 'i18next';

const CODE = 'demo_not_recorded';
const NAME = 'cvaNotInDemo';

export function installNotInDemoMessage(): void {
  i18next.use({
    type: 'postProcessor',
    name: NAME,
    process: (value: string) => (typeof value === 'string' && value.includes(CODE) ? i18next.t('errors.notInDemo') : value),
  });
  const current = i18next.options.postProcess;
  const list = Array.isArray(current) ? current : typeof current === 'string' ? [current] : [];
  if (!list.includes(NAME)) i18next.options.postProcess = [...list, NAME];
}
