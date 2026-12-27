// Names the browser tab after a reading page, in the reader's language, and keeps the plain name everywhere
// else.
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import { isDemo } from '../demo/flag';
import { nameOf, PLAIN_NAME, publicPageAt } from './publicPages.mjs';

export function usePageName(): void {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  useEffect(() => {
    if (isDemo()) return;
    const page = publicPageAt(pathname);
    document.title = page ? nameOf(page, (key, values) => t(key, values ?? {})) : PLAIN_NAME;
  }, [pathname, t]);
}
