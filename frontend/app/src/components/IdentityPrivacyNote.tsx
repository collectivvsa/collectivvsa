// A short explanation, for the chosen way of verifying, of what happens to the work email or work account
// a person joins with, and the technical details behind an info mark. Shows nothing for a group that does
// not verify work accounts.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { Button, withGlossary } from './ui';
import { Dialog } from './ui/Dialog';
import type { VerificationMethod } from '../api/types';

export function IdentityPrivacyNote({
  method,
  sendingWords = false,
  className = '',
}: {
  method: VerificationMethod;
  sendingWords?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const COPY: Record<Exclude<VerificationMethod, 'in_person'>, { lay: string; intro: string; fingerprint: string; handling?: string }> = {
    sso_google: { lay: 'layGoogle', intro: 'techGoogle', fingerprint: 'googleFingerprint' },
    sso_microsoft: { lay: 'layMicrosoft', intro: 'techMicrosoft', fingerprint: 'microsoftFingerprint' },
    email_code: sendingWords
      ? { lay: 'layEmailWords', intro: 'techEmailWords', fingerprint: 'emailFingerprint', handling: 'emailHandlingWords' }
      : { lay: 'layEmail', intro: 'techEmail', fingerprint: 'emailFingerprint', handling: 'emailHandling' },
  };
  if (method === 'in_person') return null;
  const copy = COPY[method];
  const bullets = [
    ...(copy.handling ? [t(`identityPrivacy.${copy.handling}`)] : []),
    t(`identityPrivacy.${copy.fingerprint}`),
    t('identityPrivacy.common.kms'),
    t('identityPrivacy.common.confirm'),
  ];

  return (
    <div className={`rounded-md border border-border bg-surface px-3 py-2.5 ${className}`}>
      <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-muted text-[13px] leading-snug">
            {withGlossary(t(`identityPrivacy.${copy.lay}`))}
          </p>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t('identityPrivacy.infoCta')}
          title={t('identityPrivacy.infoCta')}
          className="mark-lift shrink-0 self-center inline-flex items-center justify-center border-0 bg-transparent p-0 cursor-pointer"
        >
          <Mark name="info" className="h-9 w-auto" fill="var(--mark-neutral)" />
        </button>
      </div>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidthClass="max-w-2xl">
        <h2 className="font-display text-lg font-semibold mb-3">{t('identityPrivacy.common.heading')}</h2>
        <p className="text-[13px] text-text mb-3">{t(`identityPrivacy.${copy.intro}`)}</p>
        <ul className="list-disc pl-5 text-[13px] text-muted space-y-2 leading-snug">
          {bullets.map((para, i) => (
            <li key={i}>{withGlossary(para)}</li>
          ))}
        </ul>
        <div className="mt-5 flex justify-end">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('identityPrivacy.close')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
