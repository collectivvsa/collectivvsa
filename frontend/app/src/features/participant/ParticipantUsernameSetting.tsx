// The member's own name, which is also what they sign in with. A rename sends the name's hash and a copy
// sealed to the member's own key, never the name itself.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';
import { getSelf, updateParticipantUsername } from '../../api/participants';
import type { ParticipantSelf } from '../../api/types';
import { invalidateAllChannels } from '../../api/postsCache';
import { useMyName, useSealOwnName } from '../e2ee/useMyName';

export function ParticipantUsernameSetting({ initiativeId, bare = false }: { initiativeId: string; bare?: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });
  const current = useMyName(selfQuery.data, initiativeId);
  const sealOwn = useSealOwnName(initiativeId);
  const isLead = selfQuery.data?.coOrganizerState === 'accepted';

  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    setValue(current ?? '');
  }, [current]);

  // Without the member's key pair on this device, the rename is refused before anything is sent.
  const save = useMutation({
    mutationFn: async (username: string) => updateParticipantUsername(authFetch, username, initiativeId, await sealOwn(username)),
    onSuccess: (result, typed) => {
      setError('');
      const named = result.username ?? typed.trim();
      setSaved(named);
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, username: named, name: null, nameSelf: null } : old,
      );
      invalidateAllChannels(queryClient, initiativeId);
      void queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
    },
    onError: (err) => {
      setSaved(null);
      if (err instanceof ApiError && err.code === 'username_taken') {
        setError(t('participantUsername.errorTaken'));
      } else if (err instanceof ApiError && err.code === 'invalid_username') {
        setError(t('participantUsername.errorInvalid'));
      } else {
        setError(sealingLockedMessage(t, err) ?? (err instanceof ApiError ? t('participantUsername.errorGeneric', { code: err.code }) : String(err)));
      }
    },
  });

  const unchanged = value.trim() === (current ?? '');

  const content = (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('participantUsername.heading')}</div>
          <p className="text-muted text-xs mb-2">{t('participantUsername.body')}</p>
          <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-2.5 text-sm">
            {t('participantUsername.loginWarning')}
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
      <label htmlFor="participant-username" className="font-mono text-text text-[11px] font-semibold tracking-[0.5px] uppercase block mb-1.5">
        {t('participantUsername.label')}
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:w-64">
          <TextInput
            id="participant-username"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t('participantUsername.placeholder')}
            maxLength={64}
            autoComplete="off"
          />
        </div>
        <Button onClick={() => save.mutate(value.trim())} disabled={save.isPending || unchanged || value.trim() === ''}>
          {save.isPending ? t('participantUsername.saveCtaBusy') : t('participantUsername.saveCta')}
        </Button>
      </div>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mt-3 text-sm">
          {error}
        </div>
      )}
      {saved && (
        <div role="status" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-2.5 mt-3 text-sm">
          {t('participantUsername.savedLoginNote', { username: saved })}
        </div>
      )}
      <p className="text-muted text-xs mt-2">
        {t(isLead ? 'participantUsername.currentCoOrganizer' : 'participantUsername.current', {
          username: current ?? '—',
        })}
      </p>
    </>
  );

  return bare ? content : <Card>{content}</Card>;
}
