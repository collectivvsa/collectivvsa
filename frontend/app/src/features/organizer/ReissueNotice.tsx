// For the organizers while a move of the organizer seat is pending: who asked and who seconded, when it
// can be claimed, and each reader's own part. It cannot be dismissed, any of them can stop it, and the
// buttons follow the server's answer on who may second or claim.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, CopyRow, Field } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { useAuth } from '../../auth/AuthContext';
import { formatDateTime } from '../../i18n/dates';
import {
  approveOrganizerReissue,
  cancelOrganizerReissue,
  claimOrganizerReissue,
  getOrganizerReissue,
  reclaimOrganizerReissue,
  requestOrganizerReissue,
} from '../../api/initiatives';
import { seatNeedsPassword, takeSeat } from '../../auth/organizerSeat';
import { SeatPasswordField } from './SeatPasswordField';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';

const POLL_MS = 5 * 60 * 1000;

export const REISSUE_NOTICE_ID = 'reissue-notice';

export function ReissueNotice({
  initiativeId,
  viewer,
}: {
  initiativeId: string;
  viewer: 'organizer' | 'lead';
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [claimed, setClaimed] = useState<{ organizerKey: string; recoveryCode: string } | null>(null);

  const state = useQuery({
    queryKey: ['organizer-reissue', initiativeId],
    queryFn: () => getOrganizerReissue(authFetch, initiativeId),
    refetchInterval: POLL_MS,
    retry: false,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['organizer-reissue', initiativeId] });
  const ask = useMutation({ mutationFn: () => requestOrganizerReissue(authFetch, initiativeId), onSuccess: invalidate });
  const second = useMutation({ mutationFn: () => approveOrganizerReissue(authFetch, initiativeId), onSuccess: invalidate });
  const veto = useMutation({ mutationFn: () => cancelOrganizerReissue(authFetch, initiativeId), onSuccess: invalidate });
  const [password, setPassword] = useState('');
  const needsPassword = useQuery({
    queryKey: ['seat-needs-password', initiativeId],
    queryFn: () => seatNeedsPassword(authFetch, initiativeId),
    enabled: viewer === 'lead',
    staleTime: Infinity,
  });
  const seatReady = needsPassword.isSuccess;
  const seatPassword = needsPassword.data ? password : undefined;
  // Claiming makes the new organizer key and recovery code in this browser and shows them once, held only
  // in this screen's memory. If the answer was lost, they can be asked for again.
  const claim = useMutation({
    mutationFn: () => takeSeat(authFetch, initiativeId, seatPassword, (organizerCredential) =>
      claimOrganizerReissue(authFetch, initiativeId, organizerCredential)),
    onSuccess: (result) => {
      setClaimed(result);
      void invalidate();
    },
  });
  const relost = useMutation({
    mutationFn: () => takeSeat(authFetch, initiativeId, seatPassword, (organizerCredential) =>
      reclaimOrganizerReissue(authFetch, initiativeId, organizerCredential)),
    onSuccess: (result) => {
      setClaimed(result);
      void invalidate();
    },
  });

  if (claimed) {
    return (
      <div role="alert" className="mb-4 rounded-md border-2 border-border bg-note-bg px-4 py-3 text-note-fg shadow-[3px_3px_0_var(--color-border)]">
        <div className="mb-1 font-display text-[15px] font-semibold">{t('reissue.claimedHeading')}</div>
        <p className="mb-3 text-[13px] leading-relaxed">{t('reissue.claimedBody')}</p>
        <Field label={t('reissue.keyLabel')}>
          <CopyRow value={claimed.organizerKey} />
        </Field>
        <Field label={t('reissue.newCodeLabel')}>
          <CopyRow value={claimed.recoveryCode} />
        </Field>
        <p className="text-[12px] leading-relaxed text-muted">{t('reissue.claimedSignInNote')}</p>
      </div>
    );
  }

  const data = state.data;
  if (!data) return null;
  const request = data.request;

  if (!request && data.reclaimable) {
    return (
      <div
        role="alert"
        className="mb-4 rounded-md border-2 border-gold/60 bg-note-bg px-4 py-3 text-note-fg shadow-[3px_3px_0_var(--color-border)]"
      >
        <div className="flex items-start gap-3">
          <NoteMark name="key1" className="mt-0.5 h-8 w-auto shrink-0" fill="var(--mark-gold)" shadow="var(--mark-shadow)" />
          <div className="min-w-0">
            <div className="mb-1 font-display text-[15px] font-semibold">{t('reissue.lostHeading')}</div>
            <p className="mb-3 text-[13px] leading-relaxed">{t('reissue.lostBody')}</p>
            {needsPassword.data && <SeatPasswordField id="reissue-reclaim-password" value={password} onChange={setPassword} />}
            <Button onClick={() => relost.mutate()} disabled={relost.isPending || !seatReady || (needsPassword.data === true && !password)}>
              {relost.isPending ? t('reissue.lostBusy') : t('reissue.lostCta')}
            </Button>
            <p className="mt-2 text-[12px] leading-relaxed text-muted">{t('reissue.lostNote')}</p>
            {relost.isError && <p className="mt-2 text-[12px] leading-relaxed">{t('reissue.actionFailed')}</p>}
          </div>
        </div>
      </div>
    );
  }

  if (!request) return null;

  const canClaim =
    request.status === 'approved'
    && request.mine
    && !request.frozen
    && request.eligibleAt !== null
    && Date.parse(request.eligibleAt) <= Date.now();

  return (
    <div
      role="alert"
      id={REISSUE_NOTICE_ID}
      className="mb-4 rounded-md border-2 border-red/60 bg-danger-bg px-4 py-3 text-danger-fg shadow-[3px_3px_0_var(--color-border)]"
    >
      <div className="flex items-start gap-3">
        <NoteMark name="lock" className="mt-0.5 h-8 w-auto shrink-0" fill="var(--mark-red)" shadow="var(--mark-shadow)" />
        <div className="min-w-0">
          <div className="mb-1 font-display text-[15px] font-semibold">
            {request.mine ? t('reissue.pendingHeadingMine') : t('reissue.pendingHeading')}
          </div>
          <p className="mb-2 text-[13px] leading-relaxed">
            {request.status === 'approved'
              ? request.mine
                ? t('reissue.pendingApprovedMine', {
                    approver: shownName(request.approvedByName, request.approvedBy, ON_RECORD) ?? '',
                    when: request.eligibleAt ? formatDateTime(new Date(request.eligibleAt)) : '',
                  })
                : t('reissue.pendingApproved', {
                    requester: shownName(request.requestedByName, request.requestedBy, ON_RECORD) ?? '',
                    approver: shownName(request.approvedByName, request.approvedBy, ON_RECORD) ?? '',
                    when: request.eligibleAt ? formatDateTime(new Date(request.eligibleAt)) : '',
                  })
              : request.mine
                ? t('reissue.pendingRequestedMine')
                : t('reissue.pendingRequested', { requester: shownName(request.requestedByName, request.requestedBy, ON_RECORD) ?? '' })}
          </p>
          {request.frozen && <p className="mb-2 text-[12px] leading-relaxed">{t('reissue.pendingFrozen')}</p>}
          <div className="mt-1 border-t border-danger-fg/30 pt-3">
            <div className="mb-1 font-display text-[13px] font-semibold">{t('reissue.pendingYourPart')}</div>
            <p className="mb-3 text-[12px] leading-relaxed">
              {viewer === 'organizer'
                ? t('reissue.pendingWhatToDoOrganizer')
                : request.mine
                  ? t('reissue.pendingWhatToDoMine')
                  : request.canApprove
                    ? t('reissue.pendingWhatToDoSecond')
                    : t('reissue.pendingWhatToDoWaiting')}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => veto.mutate()} disabled={veto.isPending}>
                {veto.isPending ? t('reissue.stoppingBusy') : t('reissue.stopCta')}
              </Button>
              {request.canApprove && (
                <Button variant="secondary" onClick={() => second.mutate()} disabled={second.isPending}>
                  {second.isPending ? t('reissue.secondingBusy') : t('reissue.secondCta')}
                </Button>
              )}
              {canClaim && (
                <>
                  {needsPassword.data && <SeatPasswordField id="reissue-claim-password" value={password} onChange={setPassword} />}
                  <Button onClick={() => claim.mutate()} disabled={claim.isPending || !seatReady || (needsPassword.data === true && !password)}>
                    {claim.isPending ? t('reissue.claimingBusy') : t('reissue.claimCta')}
                  </Button>
                </>
              )}
            </div>
            {(ask.isError || second.isError || veto.isError || claim.isError) && (
              <p className="mt-2 text-[12px] leading-relaxed">{t('reissue.actionFailed')}</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
