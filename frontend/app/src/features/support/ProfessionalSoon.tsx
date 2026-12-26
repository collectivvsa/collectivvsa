// The section for writing to labor organizers where nobody can yet: the same card and
// message box, grayed out, with a line saying so. It asks the server for nothing and sends nothing.
import { useTranslation } from 'react-i18next';
import { Button, Card, Field } from '../../components/ui';
import { PenGlyph } from '../../components/PenGlyph';
import { SupportIntro, useSupportWords } from './SupportTab';

export function ProfessionalSoon() {
  const { t } = useTranslation();
  const words = useSupportWords('professional');
  return (
    <div className="flex flex-col gap-4">
      <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm">
        <strong className="font-semibold">{t('professional.soonHeading')}.</strong> {t('professional.soonBody')}
      </div>
      <div className="flex flex-col gap-4 opacity-70 grayscale">
        <SupportIntro who="professional" />
        <Card className="relative">
          <span className="pointer-events-none absolute -left-2 -top-3 z-10">
            <PenGlyph className="h-36 w-auto" />
          </span>
          <Field label={words.composeLabel} htmlFor="support-professional-soon" labelClassName="pl-4.5">
            <textarea
              id="support-professional-soon"
              disabled
              rows={2}
              className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none resize-none cursor-not-allowed"
              placeholder={words.composePlaceholder}
            />
          </Field>
          <Button disabled>{t('support.sendCta')}</Button>
        </Card>
      </div>
    </div>
  );
}
