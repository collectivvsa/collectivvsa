// On the create form, a side-by-side comparison of the ways a group can check who joins: what each touches
// in the employer's systems, who can get in, blocking, and approval by IT. Fixed text only.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from './marks';
import { Button } from './ui';
import { Dialog } from './ui/Dialog';

const WAYS = ['email', 'sso', 'inPerson'] as const;
const ROWS = ['records', 'whoGetsIn', 'block', 'approval'] as const;
const SSO_PROVIDERS = ['google', 'microsoft'] as const;

export function MethodComparison({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const cellText = (row: (typeof ROWS)[number], key: string) => t(`createInitiative.compare.rows.${row}.${key}`);
  const cell = (row: (typeof ROWS)[number], way: (typeof WAYS)[number]) =>
    way === 'sso' ? [...new Set(SSO_PROVIDERS.map((p) => cellText(row, p)))] : [cellText(row, way)];
  const label = (row: (typeof ROWS)[number]) => t(`createInitiative.compare.rows.${row}.label`);
  const way = (w: (typeof WAYS)[number]) => (w === 'sso' ? t('createInitiative.methodSsoLabel') : t(`createInitiative.compare.methods.${w}`));
  const values = (row: (typeof ROWS)[number], w: (typeof WAYS)[number]) =>
    cell(row, w).map((v, i) => (
      <span key={v} className={i ? 'block mt-1' : undefined}>
        {v}
      </span>
    ));

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={t('createInitiative.compare.cta')}
        className="mark-lift inline-flex items-center gap-2 border-0 bg-transparent p-0 cursor-pointer text-text text-[13px] font-medium hover:underline underline-offset-2"
      >
        <Mark name="scale" className="h-7 w-auto" />
        <span>{t('createInitiative.compare.cta')}</span>
      </button>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidthClass="max-w-4xl">
        <h2 className="font-display text-lg font-semibold mb-3">{t('createInitiative.compare.cta')}</h2>

        <table className="hidden sm:table w-full border-collapse text-[13px] leading-snug" data-testid="compare-table">
          <thead>
            <tr>
              <td className="p-2" />
              {WAYS.map((w) => (
                <th key={w} scope="col" className="p-2 text-left align-bottom font-semibold border-b-2 border-border">
                  {way(w)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r} className="border-b border-border/40 align-top">
                <th scope="row" className="p-2 text-left font-semibold w-[18%]">
                  {label(r)}
                </th>
                {WAYS.map((w) => (
                  <td key={w} className="p-2 text-muted">
                    {values(r, w)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>

        <div className="sm:hidden flex flex-col gap-4" data-testid="compare-blocks">
          {WAYS.map((w) => (
            <section key={w} aria-label={way(w)}>
              <h3 className="font-semibold text-[14px] mb-1.5">{way(w)}</h3>
              <dl className="text-[13px] leading-snug flex flex-col gap-1">
                {ROWS.map((r) => (
                  <div key={r}>
                    <dt className="font-medium inline">{label(r)}: </dt>
                    <dd className="inline text-muted">{values(r, w)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>

        <div className="mt-4 flex flex-col gap-1.5 text-muted text-[12px] leading-snug">
          <p>{t('createInitiative.compare.noteCodeAlone')}</p>
          <p>{t('createInitiative.compare.noteVisit')}</p>
        </div>
        <div className="mt-5 flex justify-end">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            {t('createInitiative.compare.close')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
