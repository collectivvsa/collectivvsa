// The Settings card for the language of the app's screens. It is not the language notifications are sent
// in, which is set beside the notification contact.
import { useTranslation } from 'react-i18next';
import { Card } from './ui';
import { LanguageToggle } from './LanguageToggle';

export function LanguageSetting({ body, account = false }: { body?: string; account?: boolean } = {}) {
  const { t } = useTranslation();
  return (
    <Card>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('language.heading')}</div>
          <p className="text-muted text-xs">{body ?? t(account ? 'language.bodyAccount' : 'language.body')}</p>
        </div>
        <LanguageToggle className="h-11 w-[80px]" />
      </div>
    </Card>
  );
}
