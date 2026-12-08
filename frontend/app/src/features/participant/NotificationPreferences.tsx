// The member's notification settings: an email address, a phone number where SMS is on, and the language
// they are written in. A stored address is never shown back, only whether each channel is on.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGES, getLanguage, type Language } from '../../i18n/language';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ConfirmEmailField, emailConfirmed, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { getSelf, updateNotifyPreference } from '../../api/participants';
import { stepUpProof } from '../../auth/memberRecovery';
import type { ParticipantSelf } from '../../api/types';
import { SMS_NOTIFICATIONS_ENABLED } from '../../config/features';

// Warns, on this device, when the typed address is at the work domain, since a password reset link can be
// sent there.
export function isWorkAddress(value: string, domain: string | undefined): boolean {
  if (!domain) return false;
  const at = value.lastIndexOf('@');
  if (at < 0) return false;
  return value.slice(at + 1).trim().toLowerCase() === domain.trim().toLowerCase();
}

export function NotificationPreferences({ domain }: { domain?: string }) {
  const { t } = useTranslation();
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();

  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });

  const [emailOn, setEmailOn] = useState<boolean | null>(null);
  const [phoneOn, setPhoneOn] = useState<boolean | null>(null);
  const [emailValue, setEmailValue] = useState('');
  const [emailAgain, setEmailAgain] = useState('');
  const [emailDigestsOn, setEmailDigestsOn] = useState<boolean | null>(null);
  const [phoneValue, setPhoneValue] = useState('');
  const [langDraft, setLangDraft] = useState<Language | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const storedLang = selfQuery.data?.notifyLang ?? null;
  const wantLang: Language =
    langDraft ?? (LANGUAGES.find((l) => l === storedLang) ?? getLanguage());
  const storedEmail = selfQuery.data?.notifyEmail ?? false;
  const storedEmailDigests = selfQuery.data?.notifyEmailDigests ?? true;
  const wantEmailDigests = emailDigestsOn ?? storedEmailDigests;
  const storedPhone = selfQuery.data?.notifyPhone ?? false;
  const wantEmail = emailOn ?? storedEmail;
  const wantPhone = SMS_NOTIFICATIONS_ENABLED && (phoneOn ?? storedPhone);

  const emailChanging = wantEmail ? emailValue.trim().length > 0 : storedEmail;
  const digestsChanging = wantEmail && (wantEmailDigests !== storedEmailDigests || emailChanging);
  const phoneChanging = wantPhone ? phoneValue.trim().length > 0 : storedPhone;
  const changingContact = emailChanging || phoneChanging;

  // Only a channel that changes is sent, and the language only while a channel is on. A contact change
  // carries a value derived from the password on this device, never the password.
  const save = useMutation({
    mutationFn: async () =>
      updateNotifyPreference(authFetch, {
        ...(emailChanging ? { notifyEmail: wantEmail ? emailValue.trim() : null } : {}),
        ...(digestsChanging ? { notifyEmailDigests: wantEmailDigests } : {}),
        ...(phoneChanging ? { notifyPhone: wantPhone ? phoneValue.trim() : null } : {}),
        notifyLang: wantEmail || wantPhone ? wantLang : null,
        ...(changingContact ? await stepUpProof(authFetch, session!.initiativeId, password) : {}),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(['participant-self'], (old: ParticipantSelf | undefined) =>
        old
          ? {
              ...old,
              notifyEmail: result.notifyEmail,
              notifyEmailDigests: result.notifyEmailDigests,
              notifyPhone: result.notifyPhone,
              notifyLang: result.notifyLang,
            }
          : old,
      );
      setEmailValue('');
      setEmailAgain('');
      setPhoneValue('');
      setEmailOn(null);
      setEmailDigestsOn(null);
      setPhoneOn(null);
      setLangDraft(null);
      setPassword('');
      setError('');
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    },
    onError: (err) => {
      if (err instanceof ApiError && (err.code === 'password_incorrect' || err.code === 'password_required')) {
        setError(t('participantNotify.errorPassword'));
        return;
      }
      setError(err instanceof ApiError ? t('participantNotify.errorGeneric', { code: err.code }) : String(err));
    },
  });

  function submit() {
    if ((wantEmail && !storedEmail && !emailValue.trim()) || (wantPhone && !storedPhone && !phoneValue.trim())) {
      setError(t('participantNotify.errorMissingValue'));
      return;
    }
    if (!emailConfirmed(emailValue, emailAgain)) {
      setError(t('emailConfirm.mismatch'));
      return;
    }
    if (changingContact && !password) {
      setError(t('participantNotify.errorPasswordRequired'));
      return;
    }
    save.mutate();
  }

  if (selfQuery.isLoading) {
    return <Card>{t('organizerDashboard.loading')}</Card>;
  }

  const channel = (
    key: 'email' | 'phone',
    on: boolean,
    setOn: (next: boolean) => void,
    value: string,
    setValue: (next: string) => void,
    stored: boolean,
  ) => (
    <div className="mb-3">
      <label htmlFor={`notify-pref-${key}`} className="flex items-start gap-2 text-[13px] text-text cursor-pointer mb-2">
        <input
          id={`notify-pref-${key}`}
          type="checkbox"
          checked={on}
          onChange={(e) => setOn(e.target.checked)}
          className="mt-0.5 accent-gold"
        />
        <span>
          {t(`participantNotify.channel.${key}`)}
          {stored && <span className="text-muted"> — {t('participantNotify.channelStored')}</span>}
        </span>
      </label>
      {on && (
        <>
          <TextInput
            aria-label={t(`participantNotify.valueLabel.${key}`)}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={
              key === 'email'
                ? t('participantSignup.notifyValuePlaceholderEmail')
                : t('participantSignup.notifyValuePlaceholderPhone')
            }
          />
          {key === 'email' && isWorkAddress(value, domain) && (
            <p role="status" className="mt-2 text-[12px] leading-relaxed text-danger-fg">
              {t('participantNotify.workAddressWarning', { domain })}
            </p>
          )}
          {key === 'email' && (
            <>
              {value.trim().length > 0 && (
                <ConfirmEmailField
                  id="notify-pref-email-confirm"
                  bare
                  value={emailAgain}
                  onChange={setEmailAgain}
                  email={value}
                />
              )}
              <label
                htmlFor="notify-pref-email-updates"
                className="flex items-start gap-2 text-[13px] text-text cursor-pointer mt-3"
              >
                <input
                  id="notify-pref-email-updates"
                  type="checkbox"
                  checked={wantEmailDigests}
                  onChange={(e) => setEmailDigestsOn(e.target.checked)}
                  className="mt-0.5 accent-gold"
                />
                <span>{t('participantNotify.updatesLabel')}</span>
              </label>
              <p className="text-muted text-[11px] mt-1">
                {t(wantEmailDigests ? 'participantNotify.updatesOnHint' : 'participantNotify.updatesOffHint')}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('participantNotify.heading')}</div>
          <p className="text-muted text-xs mb-4">{t('participantNotify.body')}</p>
        </div>
        <NoteMark
          name="bell"
          className="shrink-0"
          fill="var(--mark-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('bell')}
        />
      </div>

      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">{error}</div>}
      {saved && <div role="status" className="bg-success-bg border border-green/40 text-success-fg rounded-md px-4 py-3 mb-4 text-sm">{t('participantNotify.savedNotice')}</div>}

      <fieldset className="mb-4">
        <legend className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2">
          {t('participantNotify.methodLabel')}
        </legend>
        {channel('email', wantEmail, setEmailOn, emailValue, setEmailValue, storedEmail)}
        {SMS_NOTIFICATIONS_ENABLED && channel('phone', wantPhone, setPhoneOn, phoneValue, setPhoneValue, storedPhone)}
        <p className="text-muted text-[11px]">{t('participantNotify.bothHint')}</p>

        {(wantEmail || wantPhone) && (
          <div className="mt-4">
            <label
              htmlFor="notify-language"
              className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block"
            >
              {t('participantNotify.notifyLanguageLabel')}
            </label>
            <select
              id="notify-language"
              value={wantLang}
              onChange={(e) => setLangDraft(e.target.value as Language)}
              className="font-body bg-bg border border-border text-text w-full max-w-xs px-3 py-2 rounded-md text-sm outline-none focus:border-gold"
            >
              {LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {t(lang === 'es' ? 'nav.languageSpanish' : 'nav.languageEnglish')}
                </option>
              ))}
            </select>
            <p className="text-muted text-[11px] mt-2">{t('participantNotify.notifyLanguageHint')}</p>
          </div>
        )}
      </fieldset>

      {changingContact && (
        <div className="mb-4">
          <label
            htmlFor="notify-password"
            className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block"
          >
            {t('participantNotify.passwordLabel')}
          </label>
          <TextInput
            id="notify-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p className="text-muted text-[11px] mt-2">{t('participantNotify.passwordHint')}</p>
        </div>
      )}

      <Button onClick={submit} disabled={save.isPending}>
        {save.isPending ? t('participantNotify.submitCtaBusy') : t('participantNotify.submitCta')}
      </Button>
    </Card>
  );
}
