import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AdminAuthProvider, useAdminAuth } from './AdminAuthContext';
import { AdminLogin } from './AdminLogin';
import { AdminDashboard } from './AdminDashboard';
import { ApprovalSurface } from './ApprovalSurface';
import { useQuery } from '@tanstack/react-query';
import { fetchApproverIdentity } from '../api/admin';
import { UpdateNoticeBar } from '../pwa/UpdateNotice';
import { useUpdateReady } from '../pwa/updateStore';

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

function RoleAwareSurface() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const identity = useQuery({
    queryKey: ['admin', 'approver-identity'],
    queryFn: () => fetchApproverIdentity(adminFetch),
    staleTime: Infinity,
  });

  if (identity.isPending) return <p className="text-muted text-sm">{t('approvals.loading')}</p>;
  return identity.data?.role === 'approver' ? <ApprovalSurface /> : <AdminDashboard />;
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
