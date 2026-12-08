// A link to the privacy page, which explains what the app stores and how it is protected, shown on the
// dashboards.
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export function PrivacyLink({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to="/privacy"
      className={`inline-block font-mono text-[13px] text-teal underline underline-offset-2 ${className}`}
    >
      {t('landing.privacyLink')}
    </Link>
  );
}
