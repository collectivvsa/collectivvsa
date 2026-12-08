// The second box for typing an email address again, and the check that the two agree, ignoring only letter
// case and surrounding spaces. It sends nothing.
import { useTranslation } from 'react-i18next';
import { Field } from './Field';
import { TextInput } from './TextInput';

export function emailsAgree(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function emailConfirmed(email: string, confirmation: string): boolean {
  return email.trim().length === 0 || emailsAgree(email, confirmation);
}

interface ConfirmEmailFieldProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
  email: string;
  bare?: boolean;
}

export function ConfirmEmailField({ id, value, onChange, email, bare }: ConfirmEmailFieldProps) {
  const { t } = useTranslation();
  const diverged = value.trim().length > 0 && !emailsAgree(email, value);
  const input = (
    <TextInput
      id={id}
      type="email"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-invalid={diverged || undefined}
      placeholder={t('emailConfirm.placeholder')}
    />
  );
  return (
    <div className={bare ? 'mt-3' : undefined}>
      {bare ? (
        <>
          <label
            htmlFor={id}
            className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block"
          >
            {t('emailConfirm.label')}
          </label>
          {input}
        </>
      ) : (
        <Field label={t('emailConfirm.label')} htmlFor={id}>{input}</Field>
      )}
      {diverged && (
        <p role="status" className="mt-2 text-[12px] leading-relaxed text-danger-fg">
          {t('emailConfirm.mismatch')}
        </p>
      )}
    </div>
  );
}
