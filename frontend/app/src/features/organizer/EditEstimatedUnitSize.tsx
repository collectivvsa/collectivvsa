// The organizers' editor for the estimated number of eligible coworkers, the figure the group's progress
// is measured against. It sends the number, or an empty value to clear it.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, TextInput } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { updateEstimatedUnitSize } from '../../api/initiatives';
import type { InitiativeSummary } from '../../api/types';

export function EditEstimatedUnitSize({
  initiativeId,
  estimatedUnitSize,
}: {
  initiativeId: string;
  estimatedUnitSize: number | null;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(estimatedUnitSize != null ? String(estimatedUnitSize) : '');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: () => {
      const trimmed = value.trim();
      const size = trimmed === '' ? null : Number(trimmed);
      return updateEstimatedUnitSize(authFetch, initiativeId, size);
    },
    onSuccess: (result) => {
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, estimatedUnitSize: result.estimatedUnitSize } : old,
      );
      queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
      setEditing(false);
      setError('');
    },
    onError: (err) => {
      setError(err instanceof ApiError ? t('committee.sizeErrorGeneric', { code: err.code }) : String(err));
    },
  });

  function save() {
    const trimmed = value.trim();
    if (trimmed !== '' && (!/^\d+$/.test(trimmed) || Number(trimmed) < 1 || Number(trimmed) > 100000)) {
      setError(t('committee.sizeErrorInvalid'));
      return;
    }
    mutation.mutate();
  }

  if (!editing) {
    return (
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        {estimatedUnitSize != null ? (
          <p className="text-[13px]">{t('committee.sizeCurrent', { size: estimatedUnitSize })}</p>
        ) : (
          <p className="text-muted text-[13px] italic">{t('committee.sizePrompt')}</p>
        )}
        <button
          type="button"
          onClick={() => {
            setValue(estimatedUnitSize != null ? String(estimatedUnitSize) : '');
            setEditing(true);
          }}
          className="bg-transparent border-none text-teal text-xs cursor-pointer p-0 shrink-0"
        >
          {estimatedUnitSize != null ? t('committee.sizeEditCta') : t('committee.sizeSetCta')}
        </button>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor="estimated-unit-size" className="font-body text-muted text-xs tracking-[0.4px] uppercase block mb-1.5">
        {t('committee.sizeLabel')}
      </label>
      <div className="max-w-[10rem] mb-1">
        <TextInput
          id="estimated-unit-size"
          type="number"
          inputMode="numeric"
          min={1}
          max={100000}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={t('committee.sizePlaceholder')}
        />
      </div>
      <p className="text-muted text-[11px] mb-2">{t('committee.sizeHint')}</p>
      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-2 text-sm">{error}</div>}
      <div className="flex gap-2">
        <Button onClick={save} disabled={mutation.isPending}>
          {mutation.isPending ? t('committee.sizeSaveCtaBusy') : t('committee.sizeSaveCta')}
        </Button>
        <Button variant="ghost" onClick={() => { setEditing(false); setError(''); }} disabled={mutation.isPending}>
          {t('committee.sizeCancelCta')}
        </Button>
      </div>
    </div>
  );
}
