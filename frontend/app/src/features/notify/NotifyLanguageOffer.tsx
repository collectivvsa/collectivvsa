// Offers to set the notification language to this device's language when the two differ and notifications
// are on. Accepting saves the language only. The answer is held in memory, and nothing about it is written
// to the device.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { useLanguage } from '../../i18n/language';
import { ApiError } from '../../api/client';

export function NotifyLanguageOffer({
  notifyOn,
  storedLang,
  save,
}: {
  notifyOn: boolean;
  storedLang: string | null;
  save: (language: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const [answered, setAnswered] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [seenLanguage, setSeenLanguage] = useState(language);
  if (language !== seenLanguage) {
    setSeenLanguage(language);
    setAnswered(false);
    setError('');
  }

  const effectiveStored = storedLang ?? 'en';
  if (!notifyOn || effectiveStored === language || answered) return null;

  const name = (lang: string) => t(lang === 'es' ? 'nav.languageSpanish' : 'nav.languageEnglish');

  return (
    <div
      role="status"
      className="sticky top-2 z-30 bg-surface border border-border rounded-md px-4 py-3 mb-4 text-sm flex flex-wrap items-center justify-between gap-3"
    >
      <span className="text-text">
        {t('notifyLanguageOffer.question', { language: name(language) })}
        {error && <span className="text-red block mt-1">{error}</span>}
      </span>
      <div className="flex gap-2 shrink-0">
        <Button
          onClick={() => {
            setSaving(true);
            setError('');
            void save(language)
              .then(() => setAnswered(true))
              .catch((e: unknown) =>
                setError(
                  e instanceof ApiError
                    ? t('participantNotify.errorGeneric', { code: e.code })
                    : String(e),
                ),
              )
              .finally(() => setSaving(false));
          }}
          disabled={saving}
        >
          {saving ? t('notifyLanguageOffer.accepting') : t('notifyLanguageOffer.accept')}
        </Button>
        <Button variant="secondary" onClick={() => setAnswered(true)} disabled={saving}>
          {t('notifyLanguageOffer.decline', { language: name(effectiveStored) })}
        </Button>
      </div>
    </div>
  );
}
