// The footer at the end of the app's pages, the same on every page: what is encrypted, a link to the public
// source code, the company that runs the service and where it is hosted, the four policies and the
// open-source licenses.
import { useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SOURCE_CODE_URL } from '../config/contact';
import { InReadOver } from '../routes/inReadOver';
import { withGlossary } from './ui';

export function SiteFooter({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const overAForm = useContext(InReadOver);
  return (
    <div
      className={`border-t-2 border-border pt-6 font-mono text-[12px] text-text/70 ${className}`}
    >
      <p>{withGlossary(t('siteFooter.encryption'))}</p>
      <p className="mt-2">
        {t('siteFooter.openSource')}{' '}
        <a href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" className="text-teal underline underline-offset-2">
          {t('siteFooter.openSourceLink')}
        </a>
      </p>
      <p className="mt-2">{t('siteFooter.madeBy')}</p>
      <nav aria-label={t('legal.index.title')} className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
        <Link to="/terms" className="text-teal underline underline-offset-2">
          {t('legal.terms.title')}
        </Link>
        <Link to="/privacy-policy" className="text-teal underline underline-offset-2">
          {t('legal.privacyPolicy.title')}
        </Link>
        <Link to="/acceptable-use" className="text-teal underline underline-offset-2">
          {t('legal.acceptableUse.title')}
        </Link>
        <Link to="/community-standards" className="text-teal underline underline-offset-2">
          {t('legal.communityStandards.title')}
        </Link>
        {!overAForm && (
          <Link to="/open-source-licenses" className="text-teal underline underline-offset-2">
            {t('siteFooter.openSourceLicenses')}
          </Link>
        )}
      </nav>
    </div>
  );
}
