// The landing page's install link, shown to anyone. It opens the browser's install dialog, or on iPhone
// Safari shows the steps to add the app to the Home Screen. It sends nothing.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isInstalled, isIosSafari, promptInstall, useCanInstall } from './installStore';

const LINK_CLASS = 'font-mono text-[13px] text-teal underline underline-offset-2';

export function InstallLink({ className = '' }: { className?: string }) {
  const { t } = useTranslation();
  const canInstall = useCanInstall();
  const [iosHelpOpen, setIosHelpOpen] = useState(false);
  const ios = isIosSafari();

  if (isInstalled() || (!canInstall && !ios)) {
    return null;
  }

  if (canInstall) {
    return (
      <button type="button" onClick={() => void promptInstall()} className={`${LINK_CLASS} ${className}`}>
        {t('landing.installLink')}
      </button>
    );
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setIosHelpOpen((open) => !open)}
        aria-expanded={iosHelpOpen}
        aria-controls="install-ios-help"
        className={LINK_CLASS}
      >
        {t('landing.installLink')}
      </button>
      <p id="install-ios-help" hidden={!iosHelpOpen} className="text-muted text-xs mt-2 max-w-[420px]">
        {t('installSetting.iosBody')}
      </p>
    </div>
  );
}
