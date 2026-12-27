// The public front page: start or join a group, and links to the tour, the privacy page and the employer
// page.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { InstallLink } from '../pwa/InstallLink';
import { NoteStack } from '../components/NoteStack';
import { SiteFooter } from '../components/SiteFooter';
import { SupportTheTeam } from '../components/SupportTheTeam';
import { heroButton, withGlossary } from '../components/ui';

const START_AGAIN_SSO_ERRORS: ReadonlySet<string> = new Set([
  'access_denied',
  'missing_callback_params',
  'invalid_or_expired_state',
  'sso_code_refused',
]);

interface LandingLocationState {
  ssoError?: string;
  closed?: boolean;
  left?: boolean;
}

// A notice handed over by another page (a failed sign-in, a closed group, a group left) is shown once,
// then cleared from the history entry so a reload does not show it again.
export default function Landing() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();

  const [notice] = useState<LandingLocationState | null>(() => (location.state as LandingLocationState | null) ?? null);
  useEffect(() => {
    if (location.state) navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, []);
  const state = notice;

  return (
    <div>
      {state?.ssoError && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-6 text-sm">
          {state.ssoError === 'identity_already_used'
            ? t('membership.verifiedAlreadyUsed')
            : START_AGAIN_SSO_ERRORS.has(state.ssoError)
              ? t('ssoCallback.errorStartAgain')
              : t('ssoCallback.errorGeneric', { code: state.ssoError })}
        </div>
      )}
      {state?.closed && (
        <div role="status" className="bg-success-bg border border-green/40 text-success-fg rounded-md px-4 py-3 mb-6 text-sm">
          {withGlossary(t('landing.closedNotice'))}
        </div>
      )}
      {state?.left && (
        <div role="status" className="bg-success-bg border border-green/40 text-success-fg rounded-md px-4 py-3 mb-6 text-sm">
          {t('landing.leftNotice')}
        </div>
      )}

      <div className="grid gap-8 md:grid-cols-[1.3fr_1fr] items-start md:items-center">
        <div>
          <p className="font-mono text-xs uppercase tracking-wide text-teal mb-3.5">{t('landing.eyebrow')}</p>
          <h1 className="font-display font-bold leading-[1.06] tracking-tight mb-5 whitespace-nowrap" style={{ fontSize: 'clamp(28px, 5vw, 40px)' }}>
            {t('landing.title1')}
            <br />
            <span className="inline-block bg-gold text-text px-2 shadow-[4px_4px_0_var(--color-border)]">
              {t('landing.title2Highlight')}
            </span>
          </h1>
          <p className="text-[17px] leading-relaxed text-text/80 max-w-[460px] mb-8">{t('landing.subtitle')}</p>
          <div className="flex gap-3.5 flex-wrap">
            <Link to="/create" className={`${heroButton} bg-gold text-on-gold`}>
              {t('landing.startTitle')}
            </Link>
            <Link to="/join" className={`${heroButton} bg-bg text-text`}>
              {t('landing.joinTitle')}
            </Link>
          </div>
          <p className="mt-5 text-[14.5px] leading-relaxed text-text/80">{t('landing.freeLine')}</p>
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2">
            <Link to="/tutorial" className="font-mono text-[13px] text-teal underline underline-offset-2">
              {t('landing.tutorialLink')}
            </Link>
            <Link to="/privacy" className="font-mono text-[13px] text-teal underline underline-offset-2">
              {t('landing.privacyLink')}
            </Link>
            <Link
              to="/what-your-employer-sees"
              className="font-mono text-[13px] text-teal underline underline-offset-2"
            >
              {t('landing.employerLink')}
            </Link>
          </div>
          <div className="mt-2">
            <InstallLink />
          </div>
        </div>

        <NoteStack />
      </div>

      <div id="why" className="mt-14 p-7 border-2 border-border rounded-[4px] bg-surface shadow-[6px_6px_0_var(--color-border)]">
        <p className="font-mono text-xs uppercase tracking-wide text-teal mb-3">{t('landing.whyEyebrow')}</p>
        <p className="font-display font-medium text-[18px] leading-snug max-w-[640px]">{t('landing.whyText')}</p>
      </div>

      <SiteFooter className="mt-14">
        <div className="flex flex-wrap justify-between gap-2.5">
          <span>{withGlossary(t('landing.footer'))}</span>
          <span>{withGlossary(t('landing.footerErased'))}</span>
        </div>
      </SiteFooter>

      <SupportTheTeam className="mt-12" />
    </div>
  );
}
