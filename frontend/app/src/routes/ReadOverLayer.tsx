// Draws the reading page that was opened on top of the current one, in a dialog, with "Close and go back"
// always in view.
import { useEffect, useRef, useState, type ComponentType, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../components/ui';
import { Dialog } from '../components/ui/Dialog';
import { isPlainPress } from '../components/ReadOverLink';
import { InReadOver } from './inReadOver';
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

  const closing = useRef(false);
  useEffect(() => {
    closing.current = false;
  }, [location.key]);
  const close = () => {
    if (!reading || closing.current) return;
    closing.current = true;
    navigate(-reading.depth);
  };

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
      pinned={
        <Button variant="secondary" onClick={close}>
          {t('common.closeAndBack')}
        </Button>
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
