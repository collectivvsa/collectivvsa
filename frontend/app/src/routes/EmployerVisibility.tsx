// The public page on what an employer can and cannot see when a worker uses the app. A sign-up bar is
// shown only when no one is signed in on this page.
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useGoBack } from './useGoBack';
import { Mark, type MarkName } from '../components/marks';
import { SiteFooter } from '../components/SiteFooter';
import { SignUpInviteBar } from '../components/SignUpInviteBar';
import { withGlossary, withPageLinks } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { OnThisPage } from '../components/OnThisPage';

interface EmployerSection {
  id: string;
  heading: string;
  paras?: string[];
  rows?: { way: string; leaves: string }[];
  bullets?: string[];
}

const num = (i: number) => String(i + 1).padStart(2, '0');

const BULLET_MARKS: Record<string, MarkName[]> = {
  device: ['lock', 'warning', 'logout'],
  verify: ['login', 'check'],
  limits: ['eyeOff', 'search', 'shieldCheck', 'shredder'],
  inside: ['userPlusHat', 'chart', 'warning', 'eyeOff', 'check'],
  actions: ['lock', 'send', 'edit', 'userMinusHat'],
};
const BULLET_FALLBACK: MarkName = 'info';

const WAY_MARKS: MarkName[] = ['send', 'download', 'login', 'eyeOff'];

export default function EmployerVisibility() {
  const { t } = useTranslation();
  const goBack = useGoBack();
  const { session } = useAuth();
  const sections = t('employerPage.sections', { returnObjects: true }) as EmployerSection[];
  const PAGE_LINKS = [
    { label: t('employerPage.privacyPageLink'), to: '/privacy' },
    { label: t('legal.privacyPolicy.title'), to: '/privacy-policy' },
  ];

  return (
    <div className="max-w-3xl mx-auto">
      <button
        type="button"
        onClick={goBack}
        className="mark-lift mb-6 inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-mono text-[13px] text-teal underline underline-offset-2"
      >
        {t('employerPage.backCta')}
      </button>

      <p className="font-mono text-xs uppercase tracking-wide text-teal mb-2">{t('employerPage.eyebrow')}</p>
      <h1
        className="font-display font-bold leading-[1.08] tracking-tight mb-5"
        style={{ fontSize: 'clamp(26px, 4.5vw, 38px)' }}
      >
        {t('employerPage.title')}
      </h1>
      <p className="text-[17px] leading-relaxed text-text/80 mb-8">{withGlossary(t('employerPage.intro'))}</p>

      <OnThisPage className="mb-10" sections={sections.map((s, i) => ({ id: s.id, heading: s.heading, number: num(i) }))} />

      <div className="flex flex-col gap-10">
        {sections.map((s, i) => (
          <section key={s.id} id={s.id} className="scroll-mt-8 outline-none">
            <h2 className="font-display font-bold text-[22px] leading-snug mb-4 flex items-baseline gap-3">
              <span className="font-mono text-teal text-[15px]">{num(i)}</span>
              <span>{s.heading}</span>
            </h2>
            {s.paras?.map((p, j) => (
              <p key={j} className="text-[15.5px] leading-relaxed text-text/85 mb-3">
                {withPageLinks(p, PAGE_LINKS)}
              </p>
            ))}
            {s.rows && (
              <dl className="mt-4 mb-5 border-b border-border/40">
                {s.rows.map((row, j) => (
                  <div key={row.way} className="grid gap-x-5 gap-y-1 border-t border-border/40 py-3 text-[15px] leading-relaxed sm:grid-cols-[2fr_3fr]">
                    <dt className="flex min-w-0 items-start gap-2.5 font-semibold">
                      <Mark name={WAY_MARKS[j] ?? BULLET_FALLBACK} className="h-5 w-auto shrink-0 mt-0.5" fill="var(--mark-neutral)" />
                      <span>{row.way}</span>
                    </dt>
                    <dd className="min-w-0 text-text/85">{row.leaves}</dd>
                  </div>
                ))}
              </dl>
            )}
            {s.bullets && (
              <ul className="mt-3 flex flex-col gap-2.5">
                {s.bullets.map((b, j) => (
                  <li key={j} className="flex items-start gap-2.5 text-[15px] leading-relaxed text-text/85">
                    <Mark
                      name={BULLET_MARKS[s.id]?.[j] ?? BULLET_FALLBACK}
                      className="h-5 w-auto shrink-0 mt-0.5"
                      fill="var(--mark-neutral)"
                    />
                    <span>{withPageLinks(b, PAGE_LINKS)}</span>
                  </li>
                ))}
              </ul>
            )}

            {s.id === 'device' && (
              <div
                role="note"
                className="mt-5 bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-[15px] leading-relaxed"
              >
                <p className="font-semibold">{t('employerPage.advice')}</p>
              </div>
            )}
          </section>
        ))}
      </div>

      {!session && (
        <SignUpInviteBar
          heading={t('employerPage.ctaHeading')}
          startLabel={t('employerPage.startCta')}
          joinLabel={t('employerPage.joinCta')}
        />
      )}

      <SiteFooter className="mt-12">
        <p>{t('employerPage.notLegal')}</p>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-[13px]">
          <Link to="/privacy" className="text-teal underline underline-offset-2">
            {t('employerPage.privacyLink')}
          </Link>
        </p>
      </SiteFooter>
    </div>
  );
}
