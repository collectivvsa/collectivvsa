// The top of a console: its title, the language and light or dark switches, and sign out.
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { LanguageToggle } from '../components/LanguageToggle';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAdminAuth } from './AdminAuthContext';

export function ConsoleHeader({ title }: { title: string }) {
  const { t } = useTranslation();
  const { logout } = useAdminAuth();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
      <h1 className="font-display text-2xl font-bold">{title}</h1>
      <div className="flex items-center gap-3">
        <LanguageToggle />
        <ThemeToggle />
        <button
          type="button"
          onClick={() => void logout()}
          aria-label={t('admin.dashboard.signOut')}
          title={t('admin.dashboard.signOut')}
          className="mark-lift flex items-center justify-center gap-1 border-0 bg-transparent p-0 cursor-pointer"
        >
          <Mark name="logout" className="h-[30px] w-auto" />
        </button>
      </div>
    </div>
  );
}
