// The switch between light and dark. The choice is kept on this device and, when made on a member's
// dashboard, with their account in the group.
import { useTranslation } from 'react-i18next';
import { useTheme } from '../theme/theme';
import { useActiveTheme } from '../themes/store';

export function ThemeToggle({ className = 'h-7 w-[50px]' }: {
  className?: string;
} = {}) {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const { art } = useActiveTheme();
  const state = theme === 'light' ? 'light' : 'dark';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={state === 'dark'}
      aria-label={t('nav.darkMode')}
      title={t('nav.themeToggle')}
      onClick={() => setTheme(state === 'light' ? 'dark' : 'light')}
      className={`mark-lift inline-flex shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 ${className}`}
    >
      <art.ThemeSwitch state={state} />
    </button>
  );
}
