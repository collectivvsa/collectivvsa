// The public page on how the app protects members: what is stored and what is not, the encryption, who can
// see what, and what is deleted when a group closes. A sign-up bar is shown only when no one is signed in
// on this page.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Mark, markFrame, type MarkName } from '../components/marks';
import { useActiveTheme } from '../themes/store';
import { useAuth } from '../auth/AuthContext';
import { SiteFooter } from '../components/SiteFooter';
import { SignUpInviteBar } from '../components/SignUpInviteBar';
import { SupportTheTeam } from '../components/SupportTheTeam';
import { withGlossary, withPageLinks } from '../components/ui';
import { PrivacyDiagram } from '../features/privacy/EncryptionDiagram';
import { SOURCE_CODE_URL } from '../config/contact';
import { jumpToSection } from '../lib/jumpToSection';
import type { EncryptionDiagramName } from '../themes/art';

type DiagramPlace = 'paras' | 'bullets' | 'callout';
const DIAGRAMS: Readonly<Record<string, readonly { which: EncryptionDiagramName; after: DiagramPlace }[]>> = {
  encryption: [
    { which: 'message', after: 'paras' },
    { which: 'notify', after: 'bullets' },
  ],
  deletion: [{ which: 'shred', after: 'paras' }],
  transparency: [{ which: 'website', after: 'callout' }],
};
const diagramsAfter = (section: string, after: DiagramPlace) =>
  (DIAGRAMS[section] ?? []).filter((d) => d.after === after).map((d) => <PrivacyDiagram key={d.which} which={d.which} />);

interface PrivacyDetailsPart {
  heading?: string;
  paras?: string[];
  callout?: string;
}

interface PrivacyDetails {
  label?: string;
  parts: PrivacyDetailsPart[];
}

interface PrivacySection {
  id: string;
  heading: string;
  paras?: string[];
  bullets?: string[];
  callout?: string;
  details?: PrivacyDetails;
}

const num = (i: number) => String(i + 1).padStart(2, '0');

const BULLET_MARKS: Record<string, readonly MarkName[]> = {
  purpose: ['check', 'close', 'shieldCheck'],
  belong: ['send', 'eyeOff', 'warning'],
  identity: ['fingerprint', 'shieldCheck', 'trash', 'eyeOff'],
  organizers: ['eyeOff', 'send', 'userPlusHat'],
  team: ['eyeOff', 'shieldCheck', 'shredder'],
  encryption: ['lock', 'keyQuatrefoil', 'eyeOff', 'key1'],
  deletion: ['hourglass', 'hourglass', 'userMinusHat'],
  logs: ['close', 'clock', 'share'],
  transparency: ['file', 'key1', 'userMinusHat', 'shieldCheck'],
};

const CALLOUT_MARK: Record<string, MarkName> = { transparency: 'fingerprint' };

const PART_MARKS: Record<string, readonly MarkName[]> = { transparency: ['file', 'fingerprint'] };

const BULLET_FALLBACK: MarkName = 'info';

const BULLET_FILL: Partial<Record<MarkName, string>> = {
  login: 'var(--mark-neutral)',
};

const BULLET_BOX = 28;

function BulletMark({ name }: { name: MarkName }) {
  useActiveTheme();
  const { w, h } = markFrame(name);
  const style = w > h ? { width: BULLET_BOX } : { height: BULLET_BOX };
  return <Mark name={name} className="shrink-0 mt-1" style={style} fill={BULLET_FILL[name]} />;
}

function Callout({ section, className = '', bare = false, children }: { section: string; className?: string; bare?: boolean; children: ReactNode }) {
  return (
    <div
      role="note"
      className={`${className} flex items-start gap-3 bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm leading-relaxed`}
    >
      {!bare && <BulletMark name={CALLOUT_MARK[section] ?? BULLET_FALLBACK} />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export default function Privacy() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { session } = useAuth();
  const sections = t('privacyPage.sections', { returnObjects: true }) as PrivacySection[];

  const goBack = () => {
    if (location.key === 'default') {
      navigate('/');
    } else {
      navigate(-1);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 mb-8 bg-transparent border-0 p-0 cursor-pointer"
      >
        {t('privacyPage.backCta')}
      </button>

      <p className="font-mono text-xs uppercase tracking-wide text-teal mb-3.5">{t('privacyPage.eyebrow')}</p>
      <h1
        className="font-display font-bold leading-[1.08] tracking-tight mb-5"
        style={{ fontSize: 'clamp(26px, 4.5vw, 38px)' }}
      >
        {t('privacyPage.title')}
      </h1>
      <p className="text-[17px] leading-relaxed text-text/80 mb-5">{withGlossary(t('privacyPage.intro'))}</p>

      <div
        role="note"
        className="mb-10 bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm leading-relaxed"
      >
        <p>{t('privacyPage.notice')}</p>
        <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-[13px]">
          <Link to="/terms" className="text-teal underline underline-offset-2">
            {t('privacyPage.termsLink')}
          </Link>
          <Link to="/legal" className="text-teal underline underline-offset-2">
            {t('privacyPage.policiesLink')}
          </Link>
        </p>
      </div>

      <nav
        aria-label={t('privacyPage.tocLabel')}
        className="mb-12 p-5 border-2 border-border rounded-[4px] bg-surface shadow-[6px_6px_0_var(--color-border)]"
      >
        <p className="font-mono text-xs uppercase tracking-wide text-teal mb-3">{t('privacyPage.tocLabel')}</p>
        <ol className="font-display text-[15px] sm:columns-2 sm:gap-x-6">
          {sections.map((s, i) => (
            <li key={s.id} className="mb-2 break-inside-avoid last:mb-0">
              <a href={`#${s.id}`} onClick={(e) => jumpToSection(e, s.id)} className="underline-offset-2 hover:text-teal hover:underline">
                <span className="font-mono text-teal text-[13px] mr-2">{num(i)}</span>
                {s.heading}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="flex flex-col gap-10">
        {sections.map((s, i) => (
          <section key={s.id} id={s.id} className="scroll-mt-8 outline-none">
            <h2 className="font-display font-bold text-[22px] leading-snug mb-4 flex items-baseline gap-3">
              <span className="font-mono text-teal text-[15px]">{num(i)}</span>
              <span>{s.heading}</span>
            </h2>
            {s.paras?.map((p, j) => (
              <p key={j} className="text-[15.5px] leading-relaxed text-text/85 mb-3">
                {withGlossary(p)}
              </p>
            ))}
            {diagramsAfter(s.id, 'paras')}
            {s.bullets && (
              <ul className="mt-3 flex flex-col gap-2.5">
                {s.bullets.map((b, j) => (
                  <li key={j} className="flex items-start gap-2.5 text-[15px] leading-relaxed text-text/85">
                    <BulletMark name={BULLET_MARKS[s.id]?.[j] ?? BULLET_FALLBACK} />
                    <span>{withPageLinks(b, [{ label: t('privacyPage.employerLink'), to: '/what-your-employer-sees' }])}</span>
                  </li>
                ))}
              </ul>
            )}
            {diagramsAfter(s.id, 'bullets')}
            {s.callout && (
              <Callout section={s.id} className="mt-5">
                <p>{s.callout}</p>
                <p className="mt-2 font-mono text-[13px]">
                  <a href={SOURCE_CODE_URL} target="_blank" rel="noopener noreferrer" className="text-teal underline underline-offset-2">
                    {t('siteFooter.openSourceLink')} →
                  </a>
                </p>
              </Callout>
            )}
            {diagramsAfter(s.id, 'callout')}
            {s.details && (
              <details className="group mt-4 border-2 border-border rounded-[4px] bg-surface/60 transition-colors has-[summary:hover]:border-gold has-[summary:focus-visible]:border-gold">
                <summary className="mark-lift flex items-center gap-2 cursor-pointer list-none px-4 py-2.5 font-mono text-[13px] uppercase tracking-wide text-teal">
                  <Mark
                    name="chevronDown"
                    className="h-3.5 w-auto shrink-0 group-open:hidden"
                    fill="var(--color-teal)"
                  />
                  <Mark
                    name="chevronUp"
                    className="hidden h-3.5 w-auto shrink-0 group-open:block"
                    fill="var(--color-teal)"
                  />
                  {s.details.label ?? t('privacyPage.detailsLabel')}
                </summary>
                <div className="px-4 pb-4 pt-1 flex flex-col gap-5">
                  {s.details.parts.map((part, j) => {
                    const mark = PART_MARKS[s.id]?.[j];
                    return (
                      <div key={j}>
                        {part.heading && (
                          <h3 className="font-display font-bold text-base leading-snug mb-1.5 flex items-center gap-2">
                            {mark && <Mark name={mark} className="h-5 w-auto shrink-0" />}
                            <span>{part.heading}</span>
                          </h3>
                        )}
                        {part.paras?.map((p, k) => (
                          <p key={k} className="text-[14.5px] leading-relaxed text-text/80 mb-3 last:mb-0">
                            {withGlossary(p)}
                          </p>
                        ))}
                        {part.callout && (
                          <Callout section={s.id} bare={mark !== undefined}>
                            <p>{withPageLinks(part.callout, [{ label: t('privacyPage.repoLink'), href: SOURCE_CODE_URL }])}</p>
                          </Callout>
                        )}
                      </div>
                    );
                  })}
                </div>
              </details>
            )}
          </section>
        ))}
      </div>

      <SiteFooter className="mt-12">
        <p>{t('privacyPage.notLegal')}</p>
      </SiteFooter>

      <SupportTheTeam className="mt-12" />

      {!session && (
        <SignUpInviteBar
          heading={t('privacyPage.ctaHeading')}
          startLabel={t('privacyPage.startCta')}
          joinLabel={t('privacyPage.joinCta')}
        />
      )}
    </div>
  );
}
