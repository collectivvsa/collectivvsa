// The install offer at the bottom of the screen. "Not now" is remembered on this device for 60 days.
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui';
import { dismissInstall, promptInstall, useShowInstallBanner } from './installStore';

export function InstallPrompt() {
  const { t } = useTranslation();
  const show = useShowInstallBanner();

  if (!show) {
    return null;
  }

  return (
    <div className="fixed bottom-0 inset-x-0 bg-surface border-t border-border px-4 py-3 flex items-center justify-between gap-3 z-50">
      <span className="text-text text-sm">{t('installPrompt.body')}</span>
      <div className="flex gap-2 shrink-0">
        <Button onClick={() => void promptInstall()}>{t('installPrompt.installCta')}</Button>
        <Button variant="ghost" onClick={dismissInstall}>
          {t('installPrompt.dismissCta')}
        </Button>
      </div>
    </div>
  );
}
