// The join page: one invite code typed in, which opens that group's join page with the code in its
// address. Nothing is sent from here, and only something with the exact shape of a code goes on: never the
// unlock words, even one of them.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button, Field, TextInput } from '../components/ui';
import { NoteMark } from '../components/noteMarks';
import { cardMark } from '../components/cardMark';
import { formatInviteCode, parseInviteCode } from '../auth/signInIdentifier';
import { namesAnInviteWord } from '../crypto/inviteWords';

export default function JoinInitiative() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  function submit() {
    const clean = code.trim().toLowerCase();
    if (!clean) {
      setError(t('joinInitiative.errorMissingCode'));
      return;
    }
    if (namesAnInviteWord(clean)) {
      setError(t('joinInitiative.errorWords'));
      return;
    }
    const typed = parseInviteCode(clean);
    if (!typed) {
      setError(t('joinInitiative.errorShape'));
      return;
    }
    navigate(`/verify/${formatInviteCode(typed.id, typed.ending)}`);
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => navigate('/')}
        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 mb-6 bg-transparent border-0 p-0 cursor-pointer"
      >
        {t('joinInitiative.backCta')}
      </button>

      <p className="font-mono text-[12px] uppercase tracking-wide text-teal mb-2">{t('app.name')}</p>
      <h1
        className="font-display font-bold leading-[1.1] tracking-tight mb-3"
        style={{ fontSize: 'clamp(24px, 4vw, 34px)' }}
      >
        {t('joinInitiative.heading')}
      </h1>
      <p className="text-[15.5px] leading-relaxed text-text/85 mb-8">{t('joinInitiative.intro')}</p>

      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
          {error}
        </div>
      )}

      <section className="border-2 border-border rounded-[4px] bg-surface p-5 sm:p-6 shadow-[6px_6px_0_var(--color-border)]">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="min-w-0">
            <Field label={t('joinInitiative.codeLabel')} htmlFor="join-code">
              <TextInput
                id="join-code"
                className="font-mono text-[18px] tracking-[2px] max-w-[22ch]"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder={t('joinInitiative.codePlaceholder')}
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <p className="text-muted text-[13px] leading-snug -mt-2">{t('joinInitiative.codeHint')}</p>
            <div className="mt-5">
              <Button onClick={submit}>{t('joinInitiative.submitCta')}</Button>
            </div>
          </div>
          <NoteMark
            name="flyer"
            className="shrink-0"
            fill="var(--color-surface)"
            secondaryFill="var(--color-red)"
            tertiaryFill="var(--mark-quiet)"
            shadow="var(--mark-shadow)"
            {...cardMark('flyer')}
          />
        </div>
      </section>
    </div>
  );
}
