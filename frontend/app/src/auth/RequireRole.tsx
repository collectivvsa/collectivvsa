// Guards the organizer and member dashboards: shown only when the session's role and group match the
// address. With no session in memory it first tries the refresh cookie, and otherwise sends the visitor to
// the sign-in page.
import { PolicyReacceptanceGate } from '../features/participant/PolicyReacceptanceGate';
import { Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, Outlet, useParams } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { requestsHeld } from '../api/quiet';
import type { SubjectRole } from '../api/types';

const LOGIN_PATH: Record<SubjectRole, string> = {
  organizer: '/organizer/login',
  participant: '/participant/login',
};

export function RequireRole({ forRole, preload }: { forRole: SubjectRole; preload?: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const { session, restoreSession } = useAuth();
  const { code } = useParams<{ code: string }>();
  const [restoring, setRestoring] = useState(() => !session);
  const allowed = Boolean(session && session.role === forRole && session.initiativeId === code);
  const [opened, setOpened] = useState(allowed);
  if (allowed && !opened) setOpened(true);

  useEffect(() => {
    void preload?.().catch(() => undefined);
  }, [preload]);

  useEffect(() => {
    if (session) {
      setRestoring(false);
      return;
    }
    let cancelled = false;
    void restoreSession(forRole).finally(() => {
      if (!cancelled) setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
  }, [session, forRole, restoreSession]);

  if (restoring) {
    return (
      <p role="status" className="text-muted text-sm">
        {t(requestsHeld() ? 'auth.restoringAfterVerify' : 'auth.restoring')}
      </p>
    );
  }

  if (!allowed) {
    return <Navigate to={LOGIN_PATH[forRole]} replace state={opened ? undefined : { prefillCode: code }} />;
  }

  return (
    <Suspense
      fallback={
        <p role="status" className="text-muted text-sm">
          {t('common.loading')}
        </p>
      }
    >
      <Outlet />
      <PolicyReacceptanceGate />
    </Suspense>
  );
}
