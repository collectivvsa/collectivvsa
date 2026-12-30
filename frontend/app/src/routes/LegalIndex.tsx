// The public list of the four policy documents, with a link to the plain-language privacy page.
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { Link } from 'react-router-dom';
import type { LegalDocKey } from './LegalDoc';
import { PageBack } from './PageBack';

const DOCS: { to: string; key: LegalDocKey }[] = [
  { to: '/terms', key: 'terms' },
  { to: '/privacy-policy', key: 'privacyPolicy' },
  { to: '/acceptable-use', key: 'acceptableUse' },
  { to: '/community-standards', key: 'communityStandards' },
];

export default function LegalIndex() {
  const { t } = useTranslation();

  return (
    <div>
      <PageBack className="mb-6">{t('legal.backCta')}</PageBack>

      <h1 className="font-display font-bold leading-[1.1] tracking-tight mb-2" style={{ fontSize: 'clamp(24px, 4vw, 34px)' }}>
        {t('legal.index.title')}
      </h1>
      <p className="text-[15px] leading-relaxed text-text/85 max-w-[640px] mb-2">{t('legal.index.intro')}</p>
      <p className="text-[14px] leading-relaxed text-text/80 max-w-[640px] mb-7">
        {t('legal.index.seePrivacy')}{' '}
        <Link to="/privacy" className="text-teal underline underline-offset-2">
          {t('legal.index.privacyExplainerLink')}
        </Link>
      </p>

      <ul className="flex flex-col gap-3 max-w-[560px]">
        {DOCS.map((d) => (
          <li key={d.to}>
            <Link
              to={d.to}
              className="block border-2 border-border rounded-[4px] bg-surface p-4 shadow-[3px_3px_0_var(--color-border)] hover:-translate-x-px hover:-translate-y-px hover:shadow-[4px_4px_0_var(--color-border)] transition-transform"
            >
              <span className="font-display font-semibold text-[16px] flex items-center gap-2">
                <Mark name="file" className="h-6 w-auto shrink-0" />
                {t(`legal.${d.key}.title`)}
              </span>
              <span className="block text-muted text-[13px] mt-1">{t(`legal.index.blurbs.${d.key}`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
