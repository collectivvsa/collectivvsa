// The one action the Data tab offers: withdrawing a nomination the viewer made of someone they would go
// to. The server decides which records carry it.
import { createContext, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { withdrawTrusted } from '../../api/noShortcuts';
import type { DataRecordAction } from '../../api/types';

export const DataTabInitiative = createContext<string | null>(null);

export function RecordAction({ action }: { action: DataRecordAction }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const initiativeId = useContext(DataTabInitiative);
  const [error, setError] = useState('');
  const mutation = useMutation({
    mutationFn: () => withdrawTrusted(authFetch, initiativeId!, action.handle),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['trust', initiativeId] });
    },
    onError: (err) => setError(describeError(t, err, 'organizerFeed.errorGeneric')),
  });
  if (!initiativeId || action.kind !== 'withdraw_trust') return null;
  return (
    <div className="pt-2">
      <button
        type="button"
        className="bg-transparent border-none p-0 text-teal text-xs underline cursor-pointer"
        disabled={mutation.isPending}
        onClick={() => mutation.mutate()}
      >
        {t('trust.withdrawCta')}
      </button>
      {error && (
        <p role="alert" className="text-danger-fg text-xs mt-1">
          {error}
        </p>
      )}
    </div>
  );
}
