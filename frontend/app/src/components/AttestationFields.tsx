// The three statements a person must tick to join or create a group: their age, their location, and that
// they accept the current policies, whose version is shown. The server refuses a join or a new group
// unless all three are ticked.
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { warmPolicies } from '../routes/readOver';
import { ReadOverLink } from './ReadOverLink';

export interface AttestationState {
  age: boolean;
  us: boolean;
  terms: boolean;
}

export const EMPTY_ATTESTATIONS: AttestationState = { age: false, us: false, terms: false };

export function attestationsComplete(v: AttestationState): boolean {
  return v.age && v.us && v.terms;
}

export function AttestationFields({
  value,
  onChange,
  version,
}: {
  value: AttestationState;
  onChange: (next: AttestationState) => void;
  version?: string;
}) {
  const { t } = useTranslation();
  const box = (key: keyof AttestationState, id: string, label: ReactNode, extra = '') => (
    <label htmlFor={id} className={`flex items-start gap-2 text-[13px] text-muted cursor-pointer mb-2 ${extra}`}>
      <input
        id={id}
        type="checkbox"
        checked={value[key]}
        onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
        className="mt-0.5 accent-gold"
      />
      <span>{label}</span>
    </label>
  );
  return (
    <fieldset className="mb-4">
      <legend className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">{t('attestations.legend')}</legend>
      <div className="sm:grid sm:grid-cols-2 sm:gap-x-6">
        {box('age', 'attest-age', t('attestations.age'))}
        {box('us', 'attest-us', t('attestations.us'), 'sm:justify-end')}
      </div>
      {box('terms', 'attest-terms', <TermsLine version={version} />)}
    </fieldset>
  );
}

function TermsLine({ version }: { version?: string }) {
  const { t } = useTranslation();
  useEffect(warmPolicies, []);
  const sentence = t('attestations.terms');
  const docs = t('attestations.termsDocs');
  const at = sentence.indexOf(docs);
  const link = (
    <ReadOverLink to="/legal" className="text-teal underline underline-offset-2">
      {docs}
    </ReadOverLink>
  );
  return (
    <>
      {at >= 0 ? (
        <>
          {sentence.slice(0, at)}
          {link}
          {sentence.slice(at + docs.length)}
        </>
      ) : (
        <>
          {sentence} {link}
        </>
      )}
      {version && <span className="text-muted"> ({t('attestations.versionLabel', { version })})</span>}
    </>
  );
}
