// An address with no page: says so, inside the app's frame, and offers the main public pages.
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

export default function NotFound() {
  const { t } = useTranslation();
  const link = 'font-mono text-[13px] text-teal underline underline-offset-2';
  return (
    <div>
      <h1 className="font-display font-bold leading-[1.1] tracking-tight mb-3" style={{ fontSize: 'clamp(24px, 4vw, 34px)' }}>
        {t('routeError.noPageHeading')}
      </h1>
      <p className="text-[15.5px] leading-relaxed text-text/85 mb-4">{t('routeError.noPageBody')}</p>
      <ul className="flex flex-col gap-3">
        <li>
          <Link to="/" className={link}>
            {t('routeError.home')}
          </Link>
        </li>
        <li>
          <Link to="/tutorial" className={link}>
            {t('landing.tutorialLink')}
          </Link>
        </li>
        <li>
          <Link to="/privacy" className={link}>
            {t('landing.privacyLink')}
          </Link>
        </li>
        <li>
          <Link to="/what-your-employer-sees" className={link}>
            {t('landing.employerLink')}
          </Link>
        </li>
        <li>
          <Link to="/create" className={link}>
            {t('landing.startTitle')}
          </Link>
        </li>
        <li>
          <Link to="/join" className={link}>
            {t('landing.joinTitle')}
          </Link>
        </li>
        <li>
          <Link to="/legal" className={link}>
            {t('privacyPage.policiesLink')}
          </Link>
        </li>
      </ul>
    </div>
  );
}
