// An operator's private note on a report case or a support thread. It is never shown to members.
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { Button } from '../components/ui';
import { ApiError } from '../api/client';

export function AdminNote({
  initialNote,
  onSave,
  disabled,
}: {
  initialNote: string;
  onSave: (note: string) => Promise<unknown>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [note, setNote] = useState(initialNote);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setNote(initialNote);
    setSaved(false);
    setError('');
  }, [initialNote]);

  const save = useMutation({
    mutationFn: () => onSave(note),
    onSuccess: () => {
      setSaved(true);
      setError('');
    },
    onError: (err) => {
      setSaved(false);
      setError(err instanceof ApiError ? t('admin.dashboard.error', { code: err.code }) : String(err));
    },
  });

  return (
    <div className="mt-4 pt-3 border-t border-border">
      <label htmlFor={id} className="font-body text-muted text-xs uppercase tracking-[0.4px] mb-1 block">
        {t('adminNote.heading')}
      </label>
      <p className="text-muted text-[12px] mb-2">{t('adminNote.hint')}</p>
      <textarea
        id={id}
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
          setSaved(false);
        }}
        rows={3}
        maxLength={4000}
        disabled={disabled || save.isPending}
        className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[14px] outline-none focus:border-gold resize-vertical"
        placeholder={t('adminNote.placeholder')}
      />
      {error && (
        <div role="alert" className="text-danger-fg text-sm mt-1">
          {error}
        </div>
      )}
      <div className="flex items-center gap-3 mt-2">
        <Button variant="ghost" onClick={() => save.mutate()} disabled={disabled || save.isPending}>
          {save.isPending ? t('adminNote.saving') : t('adminNote.save')}
        </Button>
        {saved && <span className="text-muted text-sm">{t('adminNote.saved')}</span>}
      </div>
    </div>
  );
}
