// Draws the reading page that was opened on top of the current one, in a dialog, with "← Back" and a cross
// that closes it always in view.
import { useEffect, useRef, useState, type ComponentType, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { NoteMark } from '../components/noteMarks';
import { Dialog } from '../components/ui/Dialog';
import { isPlainPress } from '../components/ReadOverLink';
import { InReadOver } from './inReadOver';
import { BackControl } from './PageBack';
import { canReadOver, loadReadable, useReadOver } from './readOver';
import { RouteLoading } from './routeStatus';

function isPageBelow(path: string, below: string): boolean {
  return path === below || (path === '/join' && /^\/(join|verify)\//.test(below));
}

export function ReadOverLayer() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { reading, open } = useReadOver();
  const path = reading?.path ?? null;
  const [page, setPage] = useState<{ path: string; Page: ComponentType | null } | null>(null);

  useEffect(() => {
    if (!path) return;
    let current = true;
    loadReadable(path).then(
      (Page) => current && setPage({ path, Page }),
      () => current && setPage({ path, Page: null }),
    );
    return () => {
      current = false;
    };
  }, [path]);

  const leaving = useRef(false);
  useEffect(() => {
    leaving.current = false;
  }, [location.key]);
  const goBack = (pages: number) => {
    if (!reading || leaving.current) return;
    leaving.current = true;
    navigate(-pages);
  };
  const close = () => goBack(reading?.depth ?? 0);

  const follow = (event: MouseEvent) => {
    const link = (event.target as Element).closest('a[href]');
    if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.origin !== window.location.origin) return;
    if (!isPlainPress(event) || link.getAttribute('href')!.startsWith('#')) return;
    if (canReadOver(link.pathname)) {
      event.preventDefault();
      open(link.pathname);
    } else if (isPageBelow(link.pathname, location.pathname)) {
      event.preventDefault();
      close();
    }
  };

  const shown = page?.path === path ? page : null;
  return (
    <Dialog
      open={path !== null}
      onClose={close}
      maxWidthClass="max-w-3xl"
      dismissOnBackdrop
      scrollKey={path ?? undefined}
      topRow={
        <div className="flex items-center justify-between">
          <BackControl onClick={() => goBack(1)}>{t('legal.backCta')}</BackControl>
          <button
            type="button"
            onClick={close}
            aria-label={t('common.closeAndBack')}
            title={t('common.closeAndBack')}
            className="mark-lift -m-2.5 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-border"
          >
            <NoteMark name="close" fill="var(--color-teal)" size={24} />
          </button>
        </div>
      }
    >
      <InReadOver.Provider value={true}>
        <div onClickCapture={follow}>
          {!shown ? (
            <RouteLoading />
          ) : shown.Page ? (
            <shown.Page />
          ) : (
            <p role="alert" className="text-danger-fg text-sm">
              {t('routeError.heading')}
            </p>
          )}
        </div>
      </InReadOver.Provider>
    </Dialog>
  );
}
