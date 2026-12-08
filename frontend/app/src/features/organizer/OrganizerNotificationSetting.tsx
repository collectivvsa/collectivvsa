// In the organizer's Settings: their own notification contact. The app reads back only which channels are
// on, never the address, and changing a contact needs the organizer key, proved by a value derived from it
// in this browser.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LANGUAGES, getLanguage, type Language } from '../../i18n/language';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ConfirmEmailField, emailConfirmed, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { getOrganizerNotifyPreference, updateOrganizerNotifyPreference } from '../../api/initiatives';
import { organizerStepUpProof } from '../../auth/organizerRecovery';
import { SMS_NOTIFICATIONS_ENABLED } from '../../config/features';

export function OrganizerNotificationSetting({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const prefQuery = useQuery({
    queryKey: ['organizer-notify', initiativeId],
    queryFn: () => getOrganizerNotifyPreference(authFetch, initiativeId),
  });

  const [emailOn, setEmailOn] = useState<boolean | null>(null);
  const [phoneOn, setPhoneOn] = useState<boolean | null>(null);
  const [emailValue, setEmailValue] = useState('');
  const [emailAgain, setEmailAgain] = useState('');
  const [emailDigestsOn, setEmailDigestsOn] = useState<boolean | null>(null);
  const [phoneValue, setPhoneValue] = useState('');
  const [langDraft, setLangDraft] = useState<Language | null>(null);
  const [organizerKey, setOrganizerKey] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const storedLang = prefQuery.data?.notifyLang ?? null;
  const wantLang: Language = langDraft ?? (LANGUAGES.find((l) => l === storedLang) ?? getLanguage());
  const storedEmail = prefQuery.data?.notifyEmail ?? false;
  const storedEmailDigests = prefQuery.data?.notifyEmailDigests ?? true;
  const wantEmailDigests = emailDigestsOn ?? storedEmailDigests;
  const storedPhone = prefQuery.data?.notifyPhone ?? false;
  const wantEmail = emailOn ?? storedEmail;
  const wantPhone = SMS_NOTIFICATIONS_ENABLED && (phoneOn ?? storedPhone);

  const emailChanging = wantEmail ? emailValue.trim().length > 0 : storedEmail;
  const digestsChanging = wantEmail && (wantEmailDigests !== storedEmailDigests || emailChanging);
  const phoneChanging = wantPhone ? phoneValue.trim().length > 0 : storedPhone;
  const changingContact = emailChanging || phoneChanging;

  // A save sends only what changes: a new address or none to remove it, whether it gets updates, and the
  // language while a channel is on. Where text messages are not offered, a phone number stored earlier is
  // removed on the next save.
  const save = useMutation({
    mutationFn: async () =>
      updateOrganizerNotifyPreference(authFetch, initiativeId, {
        ...(emailChanging ? { notifyEmail: wantEmail ? emailValue.trim() : null } : {}),
        ...(digestsChanging ? { notifyEmailDigests: wantEmailDigests } : {}),
        ...(phoneChanging ? { notifyPhone: wantPhone ? phoneValue.trim() : null } : {}),
        notifyLang: wantEmail || wantPhone ? wantLang : null,
        ...(changingContact ? await organizerStepUpProof(authFetch, initiativeId, organizerKey.trim()) : {}),
      }),
    onSuccess: (result) => {
      queryClient.setQueryData(['organizer-notify', initiativeId], result);
      queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
      setEmailValue('');
      setEmailAgain('');
      setPhoneValue('');
      setEmailOn(null);
      setEmailDigestsOn(null);
      setPhoneOn(null);
      setLangDraft(null);
      setOrganizerKey('');
      setError('');
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    },
    onError: (err) => {
      if (err instanceof ApiError
        && (err.code === 'organizer_key_incorrect' || err.code === 'organizer_key_required')) {
        setError(t('organizerNotify.errorKey'));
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
    if (changingContact && !organizerKey.trim()) {
      setError(t('organizerNotify.errorKeyRequired'));
      return;
    }
    save.mutate();
  }

  if (prefQuery.isLoading) {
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
      <label htmlFor={`organizer-notify-${key}`} className="flex items-start gap-2 text-[13px] text-text cursor-pointer mb-2">
        <input
          id={`organizer-notify-${key}`}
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
          {key === 'email' && (
            <>
              {value.trim().length > 0 && (
                <ConfirmEmailField
                  id="organizer-notify-email-confirm"
                  bare
                  value={emailAgain}
                  onChange={setEmailAgain}
                  email={value}
                />
              )}
              <label
                htmlFor="organizer-notify-email-updates"
                className="flex items-start gap-2 text-[13px] text-text cursor-pointer mt-3"
              >
                <input
                  id="organizer-notify-email-updates"
                  type="checkbox"
                  checked={wantEmailDigests}
                  onChange={(e) => setEmailDigestsOn(e.target.checked)}
                  className="mt-0.5 accent-gold"
                />
                <span>{t('participantNotify.updatesLabel')}</span>
              </label>
              <p className="text-muted text-[11px] mt-1">
                {t(wantEmailDigests ? 'organizerNotify.updatesOnHint' : 'organizerNotify.updatesOffHint')}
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
          <div className="font-display text-base font-semibold mb-1">{t('organizerNotify.heading')}</div>
          <p className="text-muted text-xs mb-4">{t('organizerNotify.body')}</p>
        </div>
        <NoteMark
          name="bell"
          className="shrink-0"
          fill="var(--mark-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('bell')}
        />
      </div>

      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">
          {error}
        </div>
      )}
      {saved && (
        <div role="status" className="bg-success-bg border border-green/40 text-success-fg rounded-md px-4 py-3 mb-4 text-sm">
          {t('participantNotify.savedNotice')}
        </div>
      )}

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
              htmlFor="organizer-notify-language"
              className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block"
            >
              {t('participantNotify.notifyLanguageLabel')}
            </label>
            <select
              id="organizer-notify-language"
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
            htmlFor="organizer-notify-key"
            className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block"
          >
            {t('organizerNotify.keyLabel')}
          </label>
          <TextInput
            id="organizer-notify-key"
            type="password"
            autoComplete="off"
            value={organizerKey}
            onChange={(e) => setOrganizerKey(e.target.value)}
          />
          <p className="text-muted text-[11px] mt-2">{t('organizerNotify.keyHint')}</p>
        </div>
      )}

      <Button onClick={submit} disabled={save.isPending}>
        {save.isPending ? t('participantNotify.submitCtaBusy') : t('participantNotify.submitCta')}
      </Button>
    </Card>
  );
}
