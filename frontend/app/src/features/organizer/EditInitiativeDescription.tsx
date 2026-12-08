// The group's short description under its title, which every member reads, and the organizers' editor for
// it.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { updateInitiativeDescription } from '../../api/initiatives';
import type { InitiativeSummary } from '../../api/types';
import { useOpenedTexts } from '../../crypto/openedTexts';
import { sealingLockedMessage } from '../feed/composerError';
import { TEXT_LIMITS } from '../feed/sealedComposer';
import { shown } from '../feed/sealedPoll';
import { descriptionBody, descriptionOpened, descriptionShown } from './sealedDescription';
import { NotSealedLine, plainFieldWhereNoneShould, useGroupKeys } from '../e2ee/PostSealNote';

type Described = Pick<InitiativeSummary, 'description' | 'descriptionSealed'>;

// Every member's view of the description. A sealed one is opened in their browser with the group key.
export function InitiativeDescriptionText({ initiative }: { initiative: Described }) {
  const { t } = useTranslation();
  useOpenedTexts();
  const text = descriptionShown(initiative, t);
  if (!text) return null;
  return (
    <>
      <p className="text-[15px] leading-relaxed text-justify whitespace-pre-wrap mt-1">{text}</p>
      <DescriptionSealLines initiative={initiative} />
    </>
  );
}

function DescriptionSealLines({ initiative }: { initiative: Described }) {
  const { t } = useTranslation();
  useGroupKeys();
  const opened = descriptionOpened(initiative);
  if (opened?.state === 'open' && opened.history) {
    return <p className="text-muted text-[12px] mt-1" data-testid="description-history-sealed">{t('feed.historySealed')}</p>;
  }
  if (plainFieldWhereNoneShould(initiative.description ?? '', initiative.descriptionSealed === true)) return <NotSealedLine testId="description-not-sealed" />;
  return null;
}

// The organizers' editor. A save sends the description sealed with the group key, or an empty value to
// clear it. A description this app cannot open is never put in the edit box.
export function EditInitiativeDescription({
  initiativeId,
  initiative,
}: {
  initiativeId: string;
  initiative: Described;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  useOpenedTexts();
  const opened = descriptionOpened(initiative);
  const description = opened ? shown(opened, t) : null;
  const editable = !opened || opened.state === 'open';
  const openedText = opened?.state === 'open' ? opened.text : '';
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(openedText);
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: async () => updateInitiativeDescription(authFetch, initiativeId, await descriptionBody(initiativeId, value)),
    onSuccess: (result) => {
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) => {
        if (!old) return old;
        const next: InitiativeSummary = { ...old, description: result.description };
        if (result.descriptionSealed) next.descriptionSealed = true;
        else delete next.descriptionSealed;
        return next;
      });
      setEditing(false);
      setError('');
    },
    onError: (err) => {
      setError(sealingLockedMessage(t, err) ?? (err instanceof ApiError ? t('initiativeDescription.errorGeneric', { code: err.code }) : String(err)));
    },
  });

  if (!editing) {
    return (
      <div className="mb-4">
        {description ? (
          <>
            <p className="text-[15px] leading-relaxed text-justify whitespace-pre-wrap mb-1">{description}</p>
            <DescriptionSealLines initiative={initiative} />
          </>
        ) : opened ? null : (
          <p className="text-muted text-sm italic mb-1">{t('initiativeDescription.placeholderOrganizer')}</p>
        )}
        {editable && <button
          type="button"
          onClick={() => {
            setValue(openedText);
            setEditing(true);
          }}
          className="bg-transparent border-none text-teal text-xs cursor-pointer p-0"
        >
          {description ? t('initiativeDescription.editCta') : t('initiativeDescription.addCta')}
        </button>}
      </div>
    );
  }

  return (
    <div className="mb-4">
      <label
        htmlFor="initiative-description"
        className="font-body text-muted text-xs tracking-[0.4px] uppercase block mb-1.5"
      >
        {t('initiativeDescription.label')}
      </label>
      <textarea
        id="initiative-description"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        rows={3}
        maxLength={TEXT_LIMITS.description}
        className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical mb-2"
        placeholder={t('initiativeDescription.inputPlaceholder')}
      />
      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-2 text-sm">{error}</div>}
      <div className="flex gap-2">
        <Button onClick={() => mutation.mutate()} disabled={mutation.isPending}>
          {mutation.isPending ? t('initiativeDescription.saveCtaBusy') : t('initiativeDescription.saveCta')}
        </Button>
        <Button variant="ghost" onClick={() => { setEditing(false); setError(''); }} disabled={mutation.isPending}>
          {t('initiativeDescription.cancelCta')}
        </Button>
      </div>
    </div>
  );
}
