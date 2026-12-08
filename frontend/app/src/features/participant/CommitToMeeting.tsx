// A member's I'll come control for the group meeting, or for a meeting only verified members see. The
// answer returns the new total, which replaces the one on screen.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { answerVerifiedEvent } from '../../api/verifiedEvents';
import { refreshVerifiedEvents, useVerifiedEvent } from '../verified/eventChannel';
import { Button } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { commitToMeeting, withdrawFromMeeting } from '../../api/initiatives';
import type { InitiativeSummary, ParticipantSelf } from '../../api/types';

export function CommitToMeeting({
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
  const mutation = useMutation({
    mutationFn: () =>
      verified
        ? answerVerifiedEvent(authFetch, initiativeId, 'meeting', { committed: !committed }).then((r) => ({ committed: r.committed ?? !committed, count: r.count }))
        : committed ? withdrawFromMeeting(authFetch, initiativeId) : commitToMeeting(authFetch, initiativeId),
    onSuccess: (result) => {
      if (verified) {
        refreshVerifiedEvents(queryClient, initiativeId);
        setError('');
        return;
      }
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, meetingCommitted: result.committed } : old,
      );
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, meetingCommitmentCount: result.count } : old,
      );
      setError('');
    },
    onError: (err) => {
      setError(err instanceof ApiError ? t('meetingCommit.errorGeneric', { code: err.code }) : String(err));
    },
  });

  // While a policy acceptance is owed, only withdrawing is offered.
  if (windingDown && !committed) return null;

  return (
    <div>
      {committed && !compact && <div className="text-muted text-[13px] mb-2">{t('meetingCommit.committedNote')}</div>}
      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">{error}</div>}
      <Button variant={committed ? 'secondary' : 'primary'} onClick={() => mutation.mutate()} disabled={mutation.isPending}>
        {mutation.isPending
          ? t('meetingCommit.busy')
          : committed
            ? t('meetingCommit.committedCta')
            : t('meetingCommit.commitCta')}
      </Button>
    </div>
  );
}
