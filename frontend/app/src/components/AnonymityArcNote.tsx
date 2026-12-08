// A note on the union drive's progress card, with an explainer of how privacy changes as a drive moves on:
// the app protects the quiet early stage, and later legal steps happen outside it, under real names.
import { useState } from 'react';
import { Mark } from './marks';
import { useTranslation } from 'react-i18next';
import { Button } from './ui';
import { Dialog } from './ui/Dialog';

export function AnonymityArcNote({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <div className={`rounded-md border border-border bg-surface px-3 py-2.5 ${className}`}>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-muted text-[13px] leading-snug">{t('anonymityArc.lay')}</p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t('anonymityArc.infoCta')}
          title={t('anonymityArc.infoCta')}
          className="mark-lift shrink-0 self-center inline-flex items-center justify-center border-0 bg-transparent p-0 cursor-pointer"
        >
          <Mark name="info" className="h-9 w-auto" fill="var(--mark-neutral)" />
        </button>
      </div>

      <Dialog open={open} onClose={() => setOpen(false)}>
        <h2 className="font-display text-lg font-semibold mb-3">{t('anonymityArc.heading')}</h2>
        <p className="text-[13px] text-text mb-3">{t('anonymityArc.intro')}</p>
        <ol className="list-decimal pl-5 text-[13px] text-muted space-y-2 leading-snug">
          <li>{t('anonymityArc.step1')}</li>
          <li>{t('anonymityArc.step2')}</li>
          <li>{t('anonymityArc.step3')}</li>
        </ol>
        <p className="text-[13px] text-muted mt-3 leading-snug">{t('anonymityArc.appRole')}</p>
        <div className="mt-5 flex justify-end">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('anonymityArc.close')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
