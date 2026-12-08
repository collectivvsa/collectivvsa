// Holds an avatar or emblem choice on the screen until Save is pressed, so trying choices out sends
// nothing. Save and Discard appear only once there is a change.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui';

export function useDraftChoice<T>(serverValue: T) {
  const [draft, setDraft] = useState<{ value: T } | null>(null);
  return {
    value: draft ? draft.value : serverValue,
    dirty: draft !== null && draft.value !== serverValue,
    choose: (value: T) => setDraft({ value }),
    clear: () => setDraft(null),
  };
}

export function DraftActions({
  dirty,
  pending,
  onSave,
  onDiscard,
  what,
  children,
}: {
  dirty: boolean;
  pending: boolean;
  onSave: () => void;
  onDiscard: () => void;
  what: string;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  if (!dirty && !pending) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button onClick={onSave} disabled={pending} aria-label={t('draftChoice.saveNamed', { what })}>
        {pending ? t('draftChoice.saving') : t('draftChoice.save')}
      </Button>
      <Button
        variant="ghost"
        onClick={onDiscard}
        disabled={pending}
        aria-label={t('draftChoice.discardNamed', { what })}
      >
        {t('draftChoice.discard')}
      </Button>
      {children}
    </div>
  );
}
