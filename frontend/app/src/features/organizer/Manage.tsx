// On the Manage tab, for the organizer alone: closing the group, after a confirmation. A group held for
// review cannot be closed.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Card, Dialog, withGlossary } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { closeInitiative } from '../../api/initiatives';

export function Manage({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { authFetch, logout } = useAuth();

  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Closing sends the request, then signs out and empties the data the app fetched on this device. The
  // server then destroys the group's keys and deletes its records.
  async function confirmClose() {
    setBusy(true);
    setError('');
    try {
      await closeInitiative(authFetch, initiativeId);
      await logout();
      queryClient.clear();
      navigate('/', { state: { closed: true } });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'initiative_frozen') {
        setError(t('organizerManage.frozenError'));
      } else {
        setError(err instanceof ApiError ? t('organizerManage.errorGeneric', { code: err.code }) : String(err));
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
    <Card data-tutorial="close">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('organizerManage.heading')}</div>
          <p className="text-muted text-xs mb-5">{withGlossary(t('organizerManage.body'))}</p>
          {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">{error}</div>}
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {t('organizerManage.closeCta')}
          </Button>
        </div>
        <NoteMark
          name="shredder"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-surface)"
          tertiaryFill="var(--color-on-gold)"
          detail="var(--color-border)"
          shadow="var(--mark-shadow)"
          {...cardMark('shredder')}
        />
      </div>

      <Dialog open={confirming} onClose={cancelConfirm}>
        <div className="text-danger-fg text-[13px] mb-4">{withGlossary(t('organizerManage.confirmBody'))}</div>
        <div className="flex gap-3">
          <Button variant="danger" onClick={confirmClose} disabled={busy}>
            {busy ? t('organizerManage.confirmCtaBusy') : t('organizerManage.confirmCta')}
          </Button>
          <Button variant="ghost" onClick={cancelConfirm} disabled={busy} autoFocus>
            {t('organizerManage.cancelConfirmCta')}
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
