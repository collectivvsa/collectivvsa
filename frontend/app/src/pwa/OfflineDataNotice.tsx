// A warning on every page that signing out did not finish deleting the offline check-in data on this
// device, with a retry. It stays until a retry confirms the deletion.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../auth/AuthContext';
import { Button } from '../components/ui/Button';

export function OfflineDataNotice() {
  const { offlineDataWipeUnconfirmed, retryOfflineDataWipe } = useAuth();
  const { t } = useTranslation();
  const [retrying, setRetrying] = useState(false);

  if (!offlineDataWipeUnconfirmed) return null;

  return (
    <div
      role="alert"
      className="bg-danger-bg text-danger-fg border-2 border-border shadow-[4px_4px_0_var(--color-border)] rounded-md px-4 py-3 mb-6 flex flex-wrap items-center gap-3"
    >
      <p className="text-[13px] flex-1 min-w-[16rem]">{t('offlineDataNotice.message')}</p>
      <Button
        variant="secondary"
        disabled={retrying}
        onClick={async () => {
          setRetrying(true);
          try {
            await retryOfflineDataWipe();
          } finally {
            setRetrying(false);
          }
        }}
      >
        {retrying ? t('common.loading') : t('offlineDataNotice.retry')}
      </Button>
    </div>
  );
}
