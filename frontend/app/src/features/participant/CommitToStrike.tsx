// A member's commit or withdraw control for a strike, or for a strike only verified members see.
// Withdrawing also takes the member off their strike shifts, and the card says so first.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { answerVerifiedEvent } from '../../api/verifiedEvents';
import { refreshVerifiedEvents, useVerifiedEvent } from '../verified/eventChannel';
import { Button } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { commitToStrike, withdrawFromStrike } from '../../api/initiatives';
import { useQuery } from '@tanstack/react-query';
import { getStrikeShifts, strikeShiftsKey } from '../../api/strikeShifts';
import type { InitiativeSummary, ParticipantSelf } from '../../api/types';

export function CommitToStrike({
  initiativeId,
  committed,
  compact = false,
  windingDown = false,
}: {
  initiativeId: string;
  committed: boolean;
  compact?: boolean;
  windingDown?: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');

  const verified = useVerifiedEvent();
  const scope = verified ? 'verified' : 'group';
  const shiftsQuery = useQuery({
    queryKey: strikeShiftsKey(initiativeId, scope),
    queryFn: () => getStrikeShifts(authFetch, initiativeId, scope),
    enabled: committed,
  });
  const onShifts = (shiftsQuery.data?.shifts ?? []).some((s) => s.mine);
  const mutation = useMutation({
    mutationFn: () =>
      verified
        ? answerVerifiedEvent(authFetch, initiativeId, 'strike', { committed: !committed }).then((r) => ({ committed: r.committed ?? !committed, count: r.count }))
        : committed ? withdrawFromStrike(authFetch, initiativeId) : commitToStrike(authFetch, initiativeId),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: strikeShiftsKey(initiativeId, scope) });
      if (verified) {
        refreshVerifiedEvents(queryClient, initiativeId);
        setError('');
        return;
      }
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, strikeCommitted: result.committed } : old,
      );
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, strikeCommitmentCount: result.count } : old,
      );
      setError('');
    },
    onError: (err) => {
      setError(err instanceof ApiError ? t('strikeCommit.errorGeneric', { code: err.code }) : String(err));
    },
  });

  // While a policy acceptance is owed, only withdrawing is offered.
  if (windingDown && !committed) return null;

  return (
    <div>
      {committed && !compact && <div className="text-muted text-[13px] mb-2">{t('strikeCommit.committedNote')}</div>}
      {committed && onShifts && <div className="text-muted text-[12px] mb-2">{t('shifts.takeBackWarning')}</div>}
      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">{error}</div>}
      <Button variant={committed ? 'secondary' : 'primary'} onClick={() => mutation.mutate()} disabled={mutation.isPending}>
        {mutation.isPending
          ? t('strikeCommit.busy')
          : committed
            ? t('strikeCommit.committedCta')
            : t('strikeCommit.commitCta')}
      </Button>
    </div>
  );
}
