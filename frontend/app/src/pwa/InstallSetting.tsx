// The install card in Settings, for members and organizers, with the steps for iPhone Safari. It sends
// nothing to the server.
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../components/ui';
import { NoteMark } from '../components/noteMarks';
import { cardMark } from '../components/cardMark';
import { isInstalled, isIosSafari, promptInstall, useCanInstall } from './installStore';

export function InstallSetting() {
  const { t } = useTranslation();
  const canInstall = useCanInstall();
  const installed = isInstalled();
  const ios = isIosSafari();

  if (installed || (!canInstall && !ios)) {
    return null;
  }

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('installSetting.heading')}</div>
          {canInstall ? (
            <>
              <p className="text-muted text-xs mb-3">{t('installSetting.body')}</p>
              <Button onClick={() => void promptInstall()}>{t('installPrompt.installCta')}</Button>
            </>
          ) : (
            <p className="text-muted text-xs">{t('installSetting.iosBody')}</p>
          )}
        </div>
        <NoteMark
          name="gear"
          className="shrink-0"
          fill="var(--mark-neutral)"
          shadow="var(--mark-shadow)"
          {...cardMark('gear')}
        />
      </div>
    </Card>
  );
}
