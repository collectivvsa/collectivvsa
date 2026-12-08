// The Settings card for choosing the app's look, shown only when this build offers more than one. The
// choice is kept on this device and, when made on a member's dashboard, with their account in the group.
import { useTranslation } from 'react-i18next';
import { Button, Card } from './ui';
import { NoteMark } from './noteMarks';
import { cardMark } from './cardMark';
import { THEMES } from '../themes/registry';
import { setActiveTheme, useActiveTheme } from '../themes/store';

export function ThemeSetting({ account = false }: { account?: boolean }) {
  const { t } = useTranslation();
  const active = useActiveTheme();
  if (THEMES.length < 2) return null;
  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 mb-3">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('themeSetting.heading')}</div>
          <p className="text-muted text-xs">{t(account ? 'themeSetting.bodyAccount' : 'themeSetting.body')}</p>
        </div>
        <NoteMark
          name="picture"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-surface)"
          quaternaryFill="var(--mark-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('picture')}
        />
      </div>
      <div role="radiogroup" aria-label={t('themeSetting.heading')} className="flex flex-wrap gap-2">
        {THEMES.map((theme) => {
          const on = theme.id === active.id;
          return (
            <Button
              key={theme.id}
              type="button"
              role="radio"
              aria-checked={on}
              variant={on ? 'primary' : 'secondary'}
              className="px-4 py-2 text-sm"
              onClick={() => setActiveTheme(theme.id)}
            >
              {t(`themeSetting.names.${theme.id}`)}
            </Button>
          );
        })}
      </div>
    </Card>
  );
}
