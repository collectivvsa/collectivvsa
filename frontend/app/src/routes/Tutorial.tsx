// The public picture walkthrough, one step at a time, with a track for organizers and one for members. The
// pictures, where the build carries them, are screenshots of a demo group.
import { useState } from 'react';
import { heroButton } from '../components/ui';
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../i18n/language';
import { Link } from 'react-router-dom';
import { useGoBack } from './useGoBack';
import { Mark } from '../components/marks';
import { useTheme } from '../theme/theme';
import { TUTORIAL_SHOTS } from '../themes/registry';
import { SiteFooter } from '../components/SiteFooter';
import { SupportTheTeam } from '../components/SupportTheTeam';
import { Tabs } from '../components/ui/Tabs';
import { tabId, tabPanelId } from '../components/ui/tabIds';
import { Dialog } from '../components/ui/Dialog';
import { demoOffered } from '../demo/offered';
import { DEMO_PAGE } from '../demo/DemoRoute';
import {
  TRACK_FINISH_HREF,
  TUTORIAL_TRACKS,
  stepsForTrack,
  shotLang,
  tutorialShotPath,
  tutorialShotSrcSet,
  DEMO_EMPLOYER,
  type TutorialTrack,
} from '../features/tutorial/steps';

export default function Tutorial() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const goBack = useGoBack();
  const { theme } = useTheme();
  const shots = TUTORIAL_SHOTS;
  const [track, setTrack] = useState<TutorialTrack>('organizer');
  const [index, setIndex] = useState(0);
  const [unavailable, setUnavailable] = useState<Record<string, boolean>>({});
  const [zoomed, setZoomed] = useState<string | null>(null);

  const steps = stepsForTrack(track);
  const step = steps[index];
  const total = steps.length;
  const atStart = index === 0;
  const atEnd = index === total - 1;
  if (!step) return null;

  return (
    <div>
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 mb-6 bg-transparent border-0 p-0 cursor-pointer"
      >
        {t('tutorial.back')}
      </button>

      <p className="font-mono text-[12px] uppercase tracking-wide text-teal mb-2">{t('tutorial.eyebrow')}</p>
      <h1 className="font-display text-2xl font-bold mb-5">{t('tutorial.heading')}</h1>
      {demoOffered && (
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3 mb-6">
          <p className="text-[14px] leading-relaxed text-text/85 flex-1 min-w-[min(16rem,100%)] m-0">{t('tutorial.demoInvite')}</p>
          <a href={DEMO_PAGE} className={`${heroButton} bg-surface text-text inline-flex items-center no-underline shrink-0`}>
            {t('tutorial.demoOpen')}
          </a>
        </div>
      )}
      <Tabs
        tab={track}
        onChange={(next) => {
          setTrack(next);
          setIndex(0);
        }}
        tabs={TUTORIAL_TRACKS.map((key): [TutorialTrack, string] => [key, t(`tutorial.tracks.${key}`)])}
        sublabels={Object.fromEntries(TUTORIAL_TRACKS.map((key) => [key, t(`tutorial.trackIntro.${key}`)])) as Record<TutorialTrack, string>}
        aria-label={t('tutorial.tracksLabel')}
        className="rounded-t-md"
      />

      <div role="tabpanel" id={tabPanelId(track)} aria-labelledby={tabId(track)} className="border-2 border-border rounded-md rounded-t-none bg-surface shadow-lg p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-4 mb-1">
          <h2 className="font-display text-lg font-semibold">{t(`tutorial.steps.${step.key}.title`)}</h2>
          <span className="font-mono text-xs text-muted shrink-0" aria-hidden="true">
            {index + 1} / {total}
          </span>
        </div>
        <p data-tut="body" className="text-[13px] leading-relaxed text-text/85 mb-4 sm:min-h-[4rem]">{t(`tutorial.steps.${step.key}.body`)}</p>

        <div className="mb-5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-4">
            <button
              type="button"
              onClick={() => setIndex((i) => Math.max(0, i - 1))}
              disabled={atStart}
              className={`${heroButton} bg-surface text-text inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed disabled:active:translate-x-0 disabled:active:translate-y-0`}
            >
              <Mark name="chevronLeft" className="h-5 w-auto shrink-0" fill="var(--mark-quiet)" />{' '}
              {t('tutorial.prev')}
            </button>

            {atEnd ? (
              <Link to={TRACK_FINISH_HREF[track]} className={`${heroButton} bg-gold text-on-gold`}>
                {t(`tutorial.finishCta.${track}`)}
              </Link>
            ) : (
              <button type="button" onClick={() => setIndex((i) => Math.min(total - 1, i + 1))} className={`${heroButton} bg-gold text-on-gold inline-flex items-center gap-1.5`}>
                {t('tutorial.next')}{' '}
                <Mark
                  name="chevronRight"
                  className="h-5 w-auto shrink-0"
                  fill="var(--mark-chalk)"
                  ink="var(--color-on-gold)"
                  shadow="var(--color-on-gold)"
                />
              </button>
            )}
          </div>

          <ol className="mt-3 flex flex-wrap items-center justify-center gap-1.5" aria-label={t('tutorial.stepsLabel')}>
            {steps.map((s, i) => (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-current={i === index ? 'step' : undefined}
                  aria-label={`${i + 1}. ${t(`tutorial.steps.${s.key}.title`)}`}
                  title={t(`tutorial.steps.${s.key}.title`)}
                  className={`font-mono text-[12px] leading-none w-7 h-7 rounded-md border-2 border-border transition-colors ${
                    i === index ? 'bg-gold text-on-gold font-bold' : 'bg-surface text-muted hover:bg-gold/15 hover:text-text'
                  }`}
                >
                  {i + 1}
                </button>
              </li>
            ))}
          </ol>
        </div>

        {!shots ? null : unavailable[`${step.key}-${theme}-${language}`] ? (
          <p
            role="status"
            className="w-full rounded-md border-2 border-dashed border-border bg-bg text-muted text-sm px-4 py-10 text-center"
          >
            {t('tutorial.shotUnavailable')}
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setZoomed(step.key)}
            className="block group w-full text-left cursor-pointer bg-transparent border-0 p-0"
            title={t('tutorial.openFull')}
          >
            <img
              key={`${step.key}-${theme}-${language}`}
              src={tutorialShotPath(shots, step.key, theme, language)}
              srcSet={tutorialShotSrcSet(shots, step.key, theme, language)}
              sizes="(min-width: 48rem) 736px, calc(100vw - 2rem)"
              alt={t(`tutorial.steps.${step.key}.alt`)}
              loading={index === 0 ? 'eager' : 'lazy'}
              onError={() => setUnavailable((prev) => ({ ...prev, [`${step.key}-${theme}-${language}`]: true }))}
              className="w-full h-auto rounded-md border-2 border-border bg-bg"
            />
            <span className="text-muted text-[11px] mt-1.5 inline-block group-hover:text-teal">{t('tutorial.openFull')}</span>
          </button>
        )}
        {shots && (
          <Dialog open={zoomed === step.key} onClose={() => setZoomed(null)} maxWidthClass="max-w-4xl" dismissOnBackdrop>
            <img
              src={tutorialShotPath(shots, step.key, theme, language, 1536)}
              alt={t(`tutorial.steps.${step.key}.alt`)}
              className="w-full h-auto rounded-md border-2 border-border bg-bg"
            />
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={() => setZoomed(null)}
                className="font-body text-sm rounded-md border-2 border-border px-3 py-1.5 cursor-pointer hover:bg-border/10"
              >
                {t('common.closeAndBack')}
              </button>
            </div>
          </Dialog>
        )}
      </div>

      {shots && (
        <p className="text-muted text-[12px] mt-6 leading-snug">
          {t('tutorial.demoNote', { company: DEMO_EMPLOYER[shotLang(shots, language)] })}
        </p>
      )}

      <SiteFooter className="mt-10" />
      <SupportTheTeam className="mt-10" />
    </div>
  );
}
