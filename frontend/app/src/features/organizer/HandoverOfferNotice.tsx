// For the organizers: a live offer to hand the organizer seat to a co-organizer, naming who offers it to
// whom and when it lapses. Only the co-organizer it names can accept or decline.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, CopyRow, Dialog, Field } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { acceptOrganizerHandover, declineOrganizerHandover, getOrganizerHandover } from '../../api/initiatives';
import { formatDateTime } from '../../i18n/dates';
import { seatNeedsPassword, takeSeat } from '../../auth/organizerSeat';
import { SeatPasswordField } from './SeatPasswordField';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';

const POLL_MS = 5 * 60 * 1000;

export function HandoverOfferNotice({
  initiativeId,
  enabled,
  seatHolder = false,
}: {
  initiativeId: string;
  enabled: boolean;
  seatHolder?: boolean;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const navigate = useNavigate();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [taken, setTaken] = useState<{ organizerKey: string; recoveryCode: string } | null>(null);
  const [password, setPassword] = useState('');
  const needsPassword = useQuery({
    queryKey: ['seat-needs-password', initiativeId],
    queryFn: () => seatNeedsPassword(authFetch, initiativeId),
    staleTime: Infinity,
  });
  const seatReady = needsPassword.isSuccess;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const state = useQuery({
    queryKey: ['organizer-handover', initiativeId],
    queryFn: () => getOrganizerHandover(authFetch, initiativeId),
    enabled: enabled && taken === null,
    refetchInterval: POLL_MS,
    retry: false,
  });

  function describe(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.code === 'nothing_offered') return t('handoverOffer.errorGone');
      if (err.code === 'frozen') return t('handoverOffer.errorFrozen');
      if (err.code === 'closing') return t('handoverOffer.errorClosing');
      if (err.code === 'initiative_frozen') return t('handoverOffer.errorFrozenDecline');
    }
    return describeError(t, err, 'handoverOffer.errorGeneric');
  }

  // Accepting makes the new organizer key and recovery code in this browser, with the member's own key
  // carried into the seat, and shows them once. They are held only in this screen's memory.
  async function accept() {
    setBusy(true);
    setError('');
    try {
      const result = await takeSeat(authFetch, initiativeId, needsPassword.data ? password : undefined, (organizerCredential) =>
        acceptOrganizerHandover(authFetch, initiativeId, organizerCredential));
      setPassword('');
      setTaken(result);
      setConfirming(false);
    } catch (err) {
      setConfirming(false);
      setError(describe(err));
      void queryClient.invalidateQueries({ queryKey: ['organizer-handover', initiativeId] });
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    setBusy(true);
    setError('');
    try {
      await declineOrganizerHandover(authFetch, initiativeId);
      void queryClient.invalidateQueries({ queryKey: ['organizer-handover', initiativeId] });
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  if (taken) {
    return (
      <div role="alert" className="mb-4 rounded-md border-2 border-border bg-note-bg px-4 py-3 text-note-fg shadow-[3px_3px_0_var(--color-border)]">
        <div className="mb-1 font-display text-[15px] font-semibold">{t('handoverOffer.takenHeading')}</div>
        <p className="mb-3 text-[13px] leading-relaxed">{t('handoverOffer.takenBody')}</p>
        <Field label={t('reissue.keyLabel')}>
          <CopyRow value={taken.organizerKey} />
        </Field>
        <Field label={t('reissue.newCodeLabel')}>
          <CopyRow value={taken.recoveryCode} />
        </Field>
        <Button onClick={() => navigate('/organizer/login', { state: { initiativeId } })}>
          {t('handoverOffer.signInCta')}
        </Button>
      </div>
    );
  }

  if (seatHolder) {
    return (
      <div role="note" className="mb-4 rounded-md border-2 border-gold/60 bg-note-bg px-4 py-3 text-note-fg shadow-[3px_3px_0_var(--color-border)]">
        <div className="mb-1 font-display text-[15px] font-semibold">{t('handoverOffer.seatHolderHeading')}</div>
        <p className="mb-3 text-[13px] leading-relaxed">{t('handoverOffer.seatHolderBody')}</p>
        <Button onClick={() => navigate('/organizer/login', { state: { initiativeId } })}>
          {t('handoverOffer.signInCta')}
        </Button>
      </div>
    );
  }

  const offer = state.data?.offer;
  if (!enabled || !offer) return null;
  const when = formatDateTime(new Date(offer.expiresAt));

  return (
    <div
      role="status"
      className="mb-4 rounded-md border-2 border-gold/60 bg-note-bg px-4 py-3 text-note-fg shadow-[3px_3px_0_var(--color-border)]"
    >
      <div className="flex items-start gap-3">
        <NoteMark name="handshake" className="mt-0.5 h-8 w-auto shrink-0" fill="var(--mark-neutral)" secondaryFill="var(--color-gold)" shadow="var(--mark-shadow)" />
        <div className="min-w-0">
          <div className="mb-1 font-display text-[15px] font-semibold">
            {offer.mine ? t('handoverOffer.headingMine') : t('handoverOffer.heading')}
          </div>
          <p className="mb-2 text-[13px] leading-relaxed">
            {offer.mine
              ? t('handoverOffer.bodyMine', { from: shownName(offer.fromName, offer.from, ON_RECORD) ?? '', when })
              : t('handoverOffer.body', { from: shownName(offer.fromName, offer.from, ON_RECORD) ?? '', to: shownName(offer.toName, offer.to, ON_RECORD) ?? '', when })}
          </p>
          <p className="mb-3 text-[12px] leading-relaxed text-muted">
            {offer.stayCoOrganizer
              ? t('handoverOffer.stays', { from: shownName(offer.fromName, offer.from, ON_RECORD) ?? '' })
              : t('handoverOffer.leaves', { from: shownName(offer.fromName, offer.from, ON_RECORD) ?? '' })}
          </p>
          {error && <p role="alert" className="mb-2 text-[12px] leading-relaxed">{error}</p>}
          {offer.mine && (
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setConfirming(true)} disabled={busy}>
                {t('handoverOffer.acceptCta')}
              </Button>
              <Button variant="secondary" onClick={() => void decline()} disabled={busy}>
                {busy && !confirming ? t('handoverOffer.declineBusy') : t('handoverOffer.declineCta')}
              </Button>
            </div>
          )}
        </div>
      </div>

      <Dialog open={confirming} onClose={() => !busy && setConfirming(false)}>
        <div className="text-[13px] mb-4">{t('handoverOffer.confirmBody', { from: shownName(offer.fromName, offer.from, ON_RECORD) ?? '' })}</div>
        {needsPassword.data && <SeatPasswordField id="handover-accept-password" value={password} onChange={setPassword} />}
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => void accept()} disabled={busy || !seatReady || (needsPassword.data === true && !password)}>
            {busy ? t('handoverOffer.acceptBusy') : t('handoverOffer.confirmCta')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy} autoFocus>
            {t('handoverOffer.cancelCta')}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
