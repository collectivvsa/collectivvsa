// A member's pledge of support, or its withdrawal. The screen shows the group's total and the member's own
// choice, never who else pledged.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { pledgeSupport, withdrawPledge } from '../../api/initiatives';
import type { InitiativeSummary, ParticipantSelf } from '../../api/types';

export function PledgeSupport({
  initiativeId,
  pledged,
  compact = false,
  windingDown = false,
  asOrganizer = false,
}: {
  initiativeId: string;
  pledged: boolean;
  compact?: boolean;
  asOrganizer?: boolean;
  windingDown?: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => (pledged ? withdrawPledge(authFetch, initiativeId) : pledgeSupport(authFetch, initiativeId)),
    onSuccess: (result) => {
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, pledged: result.pledged } : old,
      );
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, pledgeCount: result.count } : old,
      );
      setError('');
    },
    onError: (err) => {
      setError(err instanceof ApiError ? t('pledge.errorGeneric', { code: err.code }) : String(err));
    },
  });

  // While a policy acceptance is owed, only withdrawing is offered.
  if (windingDown && !pledged) return null;

  return (
    <div>
      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">{error}</div>}
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-4">
        <Button
          className="shrink-0"
          variant={pledged ? 'secondary' : 'primary'}
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
        >
          {mutation.isPending ? t('pledge.busy') : pledged ? t('pledge.pledgedCta') : t('pledge.commitCta')}
        </Button>
        {!compact && (
          <div className="grid min-w-0 flex-1">
            <div className={`col-start-1 row-start-1 text-muted text-[13px] ${pledged ? '' : 'invisible'}`}>{t('pledge.pledgedNote')}</div>
            <div className={`col-start-1 row-start-1 text-muted text-[13px] ${pledged ? 'invisible' : ''}`}>
              {t(asOrganizer ? 'pledge.promptOrganizer' : 'pledge.prompt')}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
