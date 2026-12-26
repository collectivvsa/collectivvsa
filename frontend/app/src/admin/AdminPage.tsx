// The operator console's top level, with its own sign-in state: the sign-in form, then the full console, or
// for an approver account only the approval screen, or for a labor organizer their own console. An account still on
// the password it was given sees only the screen that replaces it.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminAuthProvider, useAdminAuth } from './AdminAuthContext';
import { AdminLogin } from './AdminLogin';
import { OwnCredentialsFirst } from './CredentialsForm';
import { AdminDashboard } from './AdminDashboard';
import { ApprovalSurface } from './ApprovalSurface';
import { ProfessionalConsole } from './ProfessionalConsole';
import { useQuery } from '@tanstack/react-query';
import { fetchAccountRole } from '../api/admin';
import { UpdateNoticeBar } from '../pwa/UpdateNotice';
import { useUpdateReady } from '../pwa/updateStore';

// With no session in memory, tries once to restore it from the refresh cookie before showing the sign-in
// form.
function AdminGate() {
  const { t } = useTranslation();
  const { session, restoreSession } = useAdminAuth();
  const [restoring, setRestoring] = useState(() => !session);

  useEffect(() => {
    if (session) {
      setRestoring(false);
      return;
    }
    let cancelled = false;
    void restoreSession().finally(() => {
      if (!cancelled) setRestoring(false);
    });
    return () => {
      cancelled = true;
    };
  }, [session, restoreSession]);

  if (restoring) return <p className="text-muted text-sm">{t('auth.restoring')}</p>;

  if (!session) return <AdminLogin />;
  return <RoleAwareSurface />;
}

// Chooses the screen from the server's answer about the account. The server refuses an approver or a
// labor organizer the rest of the console whatever this screen shows.
function RoleAwareSurface() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const identity = useQuery({
    queryKey: ['admin', 'account-role'],
    queryFn: () => fetchAccountRole(adminFetch),
    staleTime: Infinity,
  });

  if (identity.isPending) return <p className="text-muted text-sm">{t('approvals.loading')}</p>;
  if (identity.data?.temporaryCredentials) return <OwnCredentialsFirst />;
  if (identity.data?.role === 'approver') return <ApprovalSurface />;
  if (identity.data?.role === 'professional') return <ProfessionalConsole />;
  return <AdminDashboard />;
}

function OperatorUpdateNotice() {
  const { session } = useAdminAuth();
  return <UpdateNoticeBar signedIn={Boolean(session)} />;
}

export default function AdminPage() {
  const updateReady = useUpdateReady();
  return (
    <AdminAuthProvider>
      <div className="min-h-screen">
        <div className="max-w-4xl mx-auto px-4 py-8 md:py-12">
          <AdminGate />
        </div>
      </div>
      {updateReady && <OperatorUpdateNotice />}
    </AdminAuthProvider>
  );
}
