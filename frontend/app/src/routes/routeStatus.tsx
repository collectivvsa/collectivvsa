// What a page shows while its code is loading, or when that code failed to load.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigation, useRouteError } from 'react-router-dom';
import { Button } from '../components/ui/Button';

function useSettled(active: boolean, ms: number): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!active) {
      setSettled(false);
      return;
    }
    const timer = setTimeout(() => setSettled(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return settled;
}

export function NavigationPending() {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const show = useSettled(navigation.state === 'loading', 150);
  return (
    <div aria-live="polite" aria-atomic="true">
      {show ? (
        <p className="text-muted text-sm flex items-center gap-2">
          <span aria-hidden className="inline-block w-3 h-3 rounded-full border-2 border-border border-t-transparent animate-spin" />
          {t('common.loading')}
        </p>
      ) : null}
    </div>
  );
}

export function RouteLoading() {
  const { t } = useTranslation();
  return (
    <div className="min-h-[50vh] py-2">
      <p role="status" className="text-muted text-sm">
        {t('common.loading')}
      </p>
    </div>
  );
}

function isStaleChunkError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /dynamically imported module|Importing a module script failed|Failed to fetch|not a valid JavaScript MIME type|Failed to load module script/i.test(
    message,
  );
}

// When a page's code is gone after an update, the page reloads once per address, marked in this tab's
// session storage under that address, so a second failure shows a message instead of reloading again.
function useRecoverOnce(stale: boolean, path: string): void {
  useEffect(() => {
    if (!stale) return;
    const key = `cva-chunk-reload:${path}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      return;
    }
    window.location.reload();
  }, [stale, path]);
}

export function RouteError() {
  const { t } = useTranslation();
  const error = useRouteError();
  const stale = isStaleChunkError(error);
  useRecoverOnce(stale, typeof window === 'undefined' ? '' : window.location.pathname);
  return (
    <div className="max-w-3xl mx-auto px-4 py-8 md:py-12">
      <div role="alert" className="bg-danger-bg border-2 border-red/40 text-danger-fg rounded-md px-4 py-4">
        <h1 className="font-display text-lg mb-1">{t(stale ? 'routeError.staleHeading' : 'routeError.heading')}</h1>
        <p className="text-sm">{t(stale ? 'routeError.staleBody' : 'routeError.body')}</p>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button onClick={() => window.location.reload()}>{t('routeError.reload')}</Button>
        <a href="/" className="text-muted text-sm underline hover:text-text">
          {t('routeError.home')}
        </a>
      </div>
    </div>
  );
}
