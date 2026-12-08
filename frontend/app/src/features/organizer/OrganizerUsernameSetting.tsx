// In the organizer's Settings: their optional display name, which members see on the organizer's posts and
// badge, with a note on what a name can reveal about them.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';
import { updateOrganizerUsername } from '../../api/initiatives';
import type { InitiativeSummary, ParticipantSelf, Post } from '../../api/types';
import { FEED_CHANNELS, postsQueryKey } from '../../api/postsCache';
import { isSittingOrganizerPost } from '../../api/posts';
import { useSealOwnName } from '../e2ee/useMyName';
import { useOrganizerOwnName } from './useOrganizerOwnName';

export function OrganizerUsernameSetting({ initiativeId, bare = false }: { initiativeId: string; bare?: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const sealOwn = useSealOwnName(initiativeId);
  const current = useOrganizerOwnName(initiativeId);

  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    setValue(current ?? '');
  }, [current]);

  // A save sends only the name's hash and a copy of the name sealed to the organizer's own key. An empty
  // name clears it. Without the organizer's key pair on this device, nothing is sent.
  const save = useMutation({
    mutationFn: async (username: string) =>
      updateOrganizerUsername(authFetch, initiativeId, username, username.trim() ? await sealOwn(username) : undefined),
    onSuccess: (answer, typed) => {
      const result = { organizerUsername: answer.organizerUsername ?? (typed.trim() || null) };
      setError('');
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, organizerUsername: result.organizerUsername, organizerName: null } : old,
      );
      for (const channel of FEED_CHANNELS) {
        queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
          old?.map((p) => (isSittingOrganizerPost(p) ? { ...p, authorUsername: result.organizerUsername, authorName: null } : p)),
        );
      }
      queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, username: result.organizerUsername, name: null, nameSelf: null } : old,
      );
      queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'invalid_username') {
        setError(t('organizerUsername.errorInvalid'));
      } else if (err instanceof ApiError && err.code === 'handover_offered') {
        setError(t('organizerUsername.errorHandoverOffered'));
      } else {
        setError(sealingLockedMessage(t, err) ?? (err instanceof ApiError ? t('organizerUsername.errorGeneric', { code: err.code }) : String(err)));
      }
    },
  });

  const content = (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('organizerUsername.heading')}</div>
          <p className="text-muted text-xs mb-2">{t('organizerUsername.body')}</p>
          <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-2.5 text-sm">
            {t('organizerUsername.warning')}
          </div>
        </div>
        <NoteMark
          name="personHat"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('personHat')}
        />
      </div>
      <label htmlFor="organizer-username" className="font-mono text-text text-[11px] font-semibold tracking-[0.5px] uppercase block mb-1.5">
        {t('organizerUsername.label')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-64">
          <TextInput
            id="organizer-username"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t('organizerUsername.placeholder')}
            maxLength={64}
            autoComplete="off"
          />
        </div>
        <Button onClick={() => save.mutate(value)} disabled={save.isPending}>
          {save.isPending ? t('organizerUsername.saveCtaBusy') : t('organizerUsername.saveCta')}
        </Button>
        {current && (
          <button
            type="button"
            onClick={() => save.mutate('')}
            disabled={save.isPending}
            className="bg-transparent border-none text-muted text-sm cursor-pointer hover:text-text px-0"
          >
            {t('organizerUsername.clearCta')}
          </button>
        )}
      </div>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mt-3 text-sm">
          {error}
        </div>
      )}
      <p className="text-muted text-xs mt-2">
        {current ? t('organizerUsername.currentNamed', { username: current }) : t('organizerUsername.currentAnonymous')}
      </p>
    </>
  );
  return bare ? content : <Card>{content}</Card>;
}
