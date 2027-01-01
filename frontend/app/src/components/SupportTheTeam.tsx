// The section for writing to the team by email or leaving it a tip, through links that leave the app.
// It can be folded away. The open page remembers that until it is reloaded, and nothing is saved or sent.
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { NoteMark } from './noteMarks';
import { CONTACT_EMAIL, DONATE_URL } from '../config/contact';
import { ADS_PAGE_ENABLED } from '../config/features';
import { Button, ButtonRow, Dialog } from './ui';
import { recordAdsEvent } from '../api/ads';

const CTA_MARKS = {
  letter: { size: 25, pull: 'my-[-3px]' },
  heart: { size: 25, pull: 'my-[-3px]' },
  picture: { size: 34, pull: 'my-[-7px]' },
} as const;

const linkBtn =
  'font-body font-semibold text-[12px] px-[18px] py-2.5 rounded-md inline-flex items-center gap-2 transition-transform duration-100 ' +
  'border-2 border-border shadow-[3px_3px_0_var(--color-border)] hover:-translate-x-px hover:-translate-y-px ' +
  'hover:shadow-[4px_4px_0_var(--color-border)] active:translate-x-[2px] active:translate-y-[2px] active:shadow-none cursor-pointer';

let foldedUntilReload = false;

// The ads choice appears only in a build with the ads page switched on. Its steps (warning shown,
// declined, accepted) are each sent to the server as just the name of the step.
export function SupportTheTeam({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const [showAdsWarning, setShowAdsWarning] = useState(false);
  const [folded, setFolded] = useState(() => foldedUntilReload);
  const contentId = useId();
  const toggle = () => {
    foldedUntilReload = !folded;
    setFolded(!folded);
  };
  const mailto = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(t('supportTeam.emailSubject'))}`;

  const showAdsDialog = () => {
    setShowAdsWarning(true);
    void recordAdsEvent('warning_shown').catch(() => {});
  };
  const declineAds = () => {
    setShowAdsWarning(false);
    void recordAdsEvent('declined').catch(() => {});
  };
  const openAds = () => {
    void recordAdsEvent('consented').catch(() => {});
    window.open('/support-ads', '_blank', 'noopener,noreferrer');
    setShowAdsWarning(false);
  };

  return (
    <section
      className={`border-2 border-border rounded-[4px] bg-surface ${
        folded ? 'px-6 py-1 shadow-[3px_3px_0_var(--color-border)]' : 'p-6 shadow-[6px_6px_0_var(--color-border)]'
      } ${className}`}
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!folded}
        aria-controls={contentId}
        className={`mark-lift flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-0 py-3 text-left font-mono text-[12px] uppercase tracking-wide text-teal ${
          folded ? '' : '-mt-3'
        }`}
      >
        {t('supportTeam.eyebrow')}
        <Mark name={folded ? 'chevronDown' : 'chevronUp'} className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
      </button>
      <div id={contentId} hidden={folded} className="@container">
        <h2 className="font-display font-bold text-[16px] leading-snug mb-2">{t('supportTeam.heading')}</h2>
        <p className="text-[13px] leading-relaxed text-text/85 max-w-[640px] mb-5 whitespace-pre-line">
          {t(ADS_PAGE_ENABLED ? 'supportTeam.body' : 'supportTeam.bodyTipsOnly')}
        </p>

        <ButtonRow className="gap-3">
          <a href={mailto} className={`${linkBtn} bg-surface text-text`}>
            <NoteMark
              name="letter"
              className={`shrink-0 ${CTA_MARKS.letter.pull}`}
              fill="var(--mark-solo)"
              size={CTA_MARKS.letter.size}
            />{' '}
            {t('supportTeam.contactCta')}
          </a>
          {DONATE_URL && (
          <a href={DONATE_URL} target="_blank" rel="noopener noreferrer" className={`${linkBtn} bg-gold text-on-gold`}>
            <NoteMark
              name="heart"
              className={`shrink-0 ${CTA_MARKS.heart.pull}`}
              fill="var(--color-red)"
              size={CTA_MARKS.heart.size}
            />{' '}
            <span className="@max-[340px]:group-data-stacked/buttons:w-0 @max-[340px]:group-data-stacked/buttons:grow">
              {t('supportTeam.donateCta')}
            </span>
          </a>
          )}
          {ADS_PAGE_ENABLED && (
          <button type="button" onClick={showAdsDialog} className={`${linkBtn} bg-surface text-text`}>
            <NoteMark
              name="picture"
              className={`shrink-0 ${CTA_MARKS.picture.pull}`}
              fill="var(--mark-neutral)"
              secondaryFill="var(--color-surface)"
              quaternaryFill="var(--mark-gold)"
              size={CTA_MARKS.picture.size}
            />{' '}
            {t('supportTeam.adsCta')}
          </button>
          )}
        </ButtonRow>

        <p className="text-muted text-[12px] mt-5 max-w-[640px]">
          {t(ADS_PAGE_ENABLED ? 'supportTeam.note' : 'supportTeam.noteTipsOnly')}
        </p>
      </div>

      <Dialog open={showAdsWarning} onClose={() => setShowAdsWarning(false)}>
        <h2 className="font-display font-bold text-[18px] mb-3 flex items-center gap-2">
          <Mark name="info" className="h-6 w-auto shrink-0" fill="var(--mark-neutral)" />{' '}
          {t('adsPage.warningHeading')}
        </h2>
        <p className="text-[14px] leading-relaxed mb-3">{t('adsPage.warning')}</p>
        <p className="text-[14px] leading-relaxed mb-4">{t('adsPage.isolation')}</p>
        <div className="flex flex-wrap gap-3">
          <Button onClick={openAds}>{t('adsPage.consentCta')}</Button>
          <Button variant="ghost" onClick={declineAds} autoFocus>
            {t('adsPage.declineCta')}
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
