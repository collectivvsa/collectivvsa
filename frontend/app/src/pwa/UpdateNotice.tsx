// The notice that a new version is ready, with a reload button. When nobody is signed in and nothing has
// been typed, the page reloads by itself, at most once per tab session.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui';
import { useAuth } from '../auth/AuthContext';
import { hasTypedSinceLoad, reloadForUpdate, useUpdateReady } from './updateStore';

// A mark in session storage that the one automatic reload has been used.
const RELOADED_KEY = 'cva-update-autoreload';

function claimOneAutoReload(): boolean {
  try {
    if (sessionStorage.getItem(RELOADED_KEY)) return false;
    sessionStorage.setItem(RELOADED_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export function UpdateNotice() {
  const { session } = useAuth();
  return <UpdateNoticeBar signedIn={Boolean(session)} />;
}

export function UpdateNoticeBar({ signedIn }: { signedIn: boolean }) {
  const { t } = useTranslation();
  const ready = useUpdateReady();
  const session = signedIn;
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!ready || dismissed) return;
    if (session) return;
    if (hasTypedSinceLoad()) return;
    if (!claimOneAutoReload()) return;
    reloadForUpdate();
  }, [ready, dismissed, session]);

  if (!ready || dismissed) {
    return null;
  }

  return (
    <div
      role="status"
      className="fixed bottom-0 inset-x-0 bg-surface border-t border-border px-4 py-3 flex items-center justify-between gap-3 z-50"
    >
      <span className="text-text text-sm">{t('updateNotice.body')}</span>
      <div className="flex gap-2 shrink-0">
        <Button onClick={reloadForUpdate}>{t('updateNotice.reloadCta')}</Button>
        <Button variant="ghost" onClick={() => setDismissed(true)}>
          {t('updateNotice.dismissCta')}
        </Button>
      </div>
    </div>
  );
}
