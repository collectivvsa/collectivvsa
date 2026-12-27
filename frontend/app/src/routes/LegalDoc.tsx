// Shows one of the four policy documents, with its version and, as the server reports it, whether that
// version is in effect yet.
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { POLICY_VERSION } from '../config/policy';
import { usePolicyGate } from '../api/usePolicyVersion';
import { formatDate } from '../i18n/dates';
import { OnThisPage } from '../components/OnThisPage';

const LISTED_FROM = 9;
const sectionId = (i: number) => `section-${i + 1}`;

export type LegalDocKey = 'terms' | 'privacyPolicy' | 'acceptableUse' | 'communityStandards';

interface LegalSection {
  heading?: string;
  paras?: string[];
  lists?: { afterPara: number; items: string[] }[];
  addressPara?: number;
}
interface LegalContent {
  title: string;
  lead?: string[];
  sections: LegalSection[];
}

export default function LegalDoc({ docKey }: { docKey: LegalDocKey }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const doc = t(`legal.${docKey}`, { returnObjects: true }) as LegalContent;
  const { policyInEffect, effectiveDate } = usePolicyGate();
  const shownDate = effectiveDate
    ? formatDate(new Date(`${effectiveDate}T12:00:00Z`), { year: 'numeric', month: 'long', day: 'numeric' })
    : '';
  const pending = policyInEffect === false && effectiveDate != null;
  const versionLabelKey = pending
    ? 'legal.versionLabelPending'
    : policyInEffect === true
      ? 'legal.versionLabelInEffect'
      : 'legal.versionLabel';

  const goBack = () => (location.key === 'default' ? navigate('/legal') : navigate(-1));

  return (
    <div>
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 mb-6 bg-transparent border-0 p-0 cursor-pointer"
      >
        {t('legal.backCta')}
      </button>

      <h1 className="font-display font-bold leading-[1.1] tracking-tight mb-2" style={{ fontSize: 'clamp(24px, 4vw, 34px)' }}>
        {doc.title}
      </h1>
      <p className={`font-mono text-xs text-muted ${pending ? 'mb-4' : 'mb-7'}`}>
        {t(versionLabelKey, { version: POLICY_VERSION, date: shownDate })}
      </p>

      {pending && (
        <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 mb-7 text-[13px] leading-relaxed max-w-[680px]">
          {t('legal.pendingNotice', { date: shownDate })}
        </div>
      )}

      <p className="text-[13px] leading-relaxed text-muted mb-7 max-w-[680px]">{t('legal.languageNote')}</p>

      {doc.sections.length >= LISTED_FROM && (
        <OnThisPage
          className="mb-8 max-w-[680px]"
          sections={doc.sections.flatMap((s, i) => (s.heading ? [{ id: sectionId(i), heading: s.heading }] : []))}
        />
      )}

      {doc.lead?.map((p, i) => (
        <p key={i} className="text-[15px] leading-relaxed text-text/85 max-w-[680px] mb-3">
          {p}
        </p>
      ))}

      <div className="flex flex-col gap-5 mt-1">
        {doc.sections.map((s, i) => (
          <section key={i} id={sectionId(i)} className="max-w-[680px] scroll-mt-8 outline-none">
            {s.heading && <h2 className="font-display text-[16px] font-semibold mb-1.5">{s.heading}</h2>}
            {(() => {
              const paras = s.paras ?? [];
              const lists = s.lists ?? [];
              const out: ReactNode[] = [];
              const pushLists = (after: number) => {
                for (const [k, l] of lists.entries()) {
                  if (l.afterPara !== after) continue;
                  out.push(
                    <ul key={`u${k}`} className="list-disc pl-5 flex flex-col gap-1.5 mt-1 mb-2">
                      {l.items.map((b, j) => (
                        <li key={`b${j}`} className="text-muted text-[14px] leading-relaxed">
                          {b}
                        </li>
                      ))}
                    </ul>,
                  );
                }
              };
              pushLists(0);
              paras.forEach((p, j) => {
                out.push(
                  j === s.addressPara ? (
                    <address
                      key={`p${j}`}
                      className="not-italic whitespace-pre-line text-muted text-[14px] leading-relaxed mb-2 last:mb-0"
                    >
                      {p}
                    </address>
                  ) : (
                    <p key={`p${j}`} className="text-muted text-[14px] leading-relaxed mb-2 last:mb-0">
                      {p}
                    </p>
                  ),
                );
                pushLists(j + 1);
              });
              return <>{out}</>;
            })()}
          </section>
        ))}
      </div>

      <div className="mt-10 pt-6 border-t-2 border-border">
        <Link to="/legal" className="font-mono text-[13px] text-teal underline underline-offset-2">
          {t('legal.hubCta')}
        </Link>
      </div>
    </div>
  );
}
