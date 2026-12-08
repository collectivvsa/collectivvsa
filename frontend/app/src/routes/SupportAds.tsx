// A page for watching ads to support the team. It is not routed in the app. Nothing loads until the
// visitor ticks the age and location statement on this page, and the ad slot holds only a placeholder.
import { useEffect, useState } from 'react';
import { heroButton } from '../components/ui';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { Link, useSearchParams } from 'react-router-dom';
import { recordAdsEvent } from '../api/ads';

export default function SupportAds() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [consented, setConsented] = useState(false);
  const [ageConfirmed, setAgeConfirmed] = useState(false);

  useEffect(() => {
    if (params.has('consent')) {
      const next = new URLSearchParams(params);
      next.delete('consent');
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  // After consent it sends one count of an ad session, linked to no member or group.
  useEffect(() => {
    if (consented) void recordAdsEvent('ad_session').catch(() => {});
  }, [consented]);

  return (
    <div>
      <Link
        to="/"
        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 mb-6"
      >
        {t('adsPage.backCta')}
      </Link>

      {consented ? (
        <div className="max-w-[660px]">
          <h1 className="font-display font-bold text-[22px] leading-snug mb-1">{t('adsPage.title')}</h1>
          <p className="text-muted text-[13px] mb-4">{t('adsPage.thanks')}</p>
          <div
            role="region"
            aria-label={t('adsPage.slotLabel')}
            className="border-2 border-dashed border-border rounded-[4px] bg-surface min-h-[240px] flex items-center justify-center text-muted text-sm"
          >
            {t('adsPage.slotPlaceholder')}
          </div>
          <p className="text-muted text-[12px] leading-relaxed mt-3">{t('adsPage.consentedNote')}</p>
        </div>
      ) : (
        <>
          <p className="font-mono text-xs uppercase tracking-wide text-teal mb-3.5">{t('adsPage.eyebrow')}</p>
          <h1
            className="font-display font-bold leading-[1.08] tracking-tight mb-5"
            style={{ fontSize: 'clamp(26px, 4.5vw, 38px)' }}
          >
            {t('adsPage.title')}
          </h1>
          <p className="text-[17px] leading-relaxed text-text/80 max-w-[640px] mb-8">{t('adsPage.intro')}</p>

          <div className="max-w-[660px] p-5 border-2 border-border rounded-[4px] bg-note-bg text-note-fg shadow-[6px_6px_0_var(--color-border)] mb-8">
            <h2 className="font-display font-bold text-[18px] mb-2 flex items-center gap-2">
              <Mark name="info" className="h-6 w-auto shrink-0" fill="var(--mark-neutral)" />{' '}
              {t('adsPage.warningHeading')}
            </h2>
            <p className="text-[15px] leading-relaxed mb-3">{t('adsPage.warning')}</p>
            <p className="text-[15px] leading-relaxed">{t('adsPage.isolation')}</p>
          </div>

          <label className="flex items-start gap-2 text-[14px] leading-relaxed max-w-[660px] mb-5 cursor-pointer">
            <input
              type="checkbox"
              checked={ageConfirmed}
              onChange={(e) => setAgeConfirmed(e.target.checked)}
              className="mt-1 shrink-0"
            />
            <span>{t('adsPage.ageConfirm')}</span>
          </label>

          <button
            type="button"
            onClick={() => setConsented(true)}
            disabled={!ageConfirmed}
            className={`${heroButton} bg-gold text-on-gold inline-flex items-center gap-2 ${
              ageConfirmed ? '' : 'opacity-50 cursor-not-allowed'
            }`}
          >
            <Mark
              name="heart"
              className="h-5 w-auto shrink-0"
              fill="var(--mark-chalk)"
              ink="var(--color-on-gold)"
              shadow="var(--color-on-gold)"
            />{' '}
            {t('adsPage.consentCta')}
          </button>
        </>
      )}
    </div>
  );
}
