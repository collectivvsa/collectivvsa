// The Leave card in a member's Settings. On confirm the server deletes the member's record and what is
// stored under it, including their posts, then this device signs out and drops its cached data.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, Dialog } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { leaveInitiative } from '../../api/participants';

export function LeaveInitiative() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { authFetch, logout } = useAuth();

  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Leaving is refused while the group is frozen, and the card says why.
  async function confirmLeave() {
    setBusy(true);
    setError('');
    try {
      await leaveInitiative(authFetch);
      await logout();
      queryClient.clear();
      navigate('/', { state: { left: true } });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'initiative_frozen') {
        setError(t('leaveInitiative.frozenError'));
      } else {
        setError(err instanceof ApiError ? t('leaveInitiative.errorGeneric', { code: err.code }) : String(err));
      }
      setBusy(false);
    }
  }

  function cancelConfirm() {
    if (!busy) {
      setConfirming(false);
    }
  }

  return (
    <Card data-tutorial="leave">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('leaveInitiative.heading')}</div>
          <p className="text-muted text-xs mb-5">{t('leaveInitiative.body')}</p>
          {error && (
            <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">
              {error}
            </div>
          )}
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {t('leaveInitiative.leaveCta')}
          </Button>
        </div>
        <NoteMark
          name="userMinusHat"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          tertiaryFill="var(--color-red)"
          quaternaryFill="var(--color-surface)"
          shadow="var(--mark-shadow)"
          {...cardMark('userMinusHat')}
        />
      </div>

      <Dialog open={confirming} onClose={cancelConfirm}>
        <div className="text-danger-fg text-[13px] mb-4">{t('leaveInitiative.confirmBody')}</div>
        <div className="flex gap-3">
          <Button variant="danger" onClick={confirmLeave} disabled={busy}>
            {busy ? t('leaveInitiative.confirmCtaBusy') : t('leaveInitiative.confirmCta')}
          </Button>
          <Button variant="ghost" onClick={cancelConfirm} disabled={busy} autoFocus>
            {t('leaveInitiative.cancelConfirmCta')}
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
