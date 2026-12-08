// The switch between English and Spanish for the app's screens. The choice is kept on this device and,
// when made on a member's dashboard, with their account in the group.
import { useTranslation } from 'react-i18next';
import { useLanguage } from '../i18n/language';
import { useTheme } from '../theme/theme';
import { useActiveTheme } from '../themes/store';

export function LanguageToggle({ className = 'h-7 w-[50px]' }: {
  className?: string;
} = {}) {
  const { t } = useTranslation();
  const { language, setLanguage } = useLanguage();
  const { theme } = useTheme();
  const { art } = useActiveTheme();
  const state = language === 'es' ? 'es' : 'en';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={state === 'es'}
      aria-label={t('nav.languageSpanish')}
      title={t('nav.languageToggle')}
      onClick={() => setLanguage(state === 'en' ? 'es' : 'en')}
      className={`mark-lift inline-flex shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 ${className}`}
    >
      <art.LanguageSwitch state={state} mode={theme === 'light' ? 'light' : 'dark'} />
    </button>
  );
}
