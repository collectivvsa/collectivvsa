// The Settings card for light or dark. On a member's dashboard its text says the choice is kept with their
// account in the group, and in the operator console that it stays on the device.
import { useTranslation } from 'react-i18next';
import { Card } from './ui';
import { ThemeToggle } from './ThemeToggle';

export function AppearanceSetting({ account = false }: { account?: boolean }) {
  const { t } = useTranslation();
  return (
    <Card>
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('appearance.heading')}</div>
          <p className="text-muted text-xs">{t(account ? 'appearance.bodyAccount' : 'appearance.body')}</p>
        </div>
        <ThemeToggle className="h-11 w-[80px]" />
      </div>
    </Card>
  );
}
