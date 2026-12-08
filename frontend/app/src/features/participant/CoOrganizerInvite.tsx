// The banner asking a member to accept or decline the organizer's invitation to become a co-organizer,
// shown while the invitation is pending. Declining is a recorded answer, and there is no dismiss.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { answerCoOrganizerInvite } from '../../api/participants';
import type { ParticipantSelf } from '../../api/types';

export function CoOrganizerInvite({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');

  // Accepting puts the member's name on the members wall and the co-organizer tag on their posts, so both
  // are asked for again.
  const answer = useMutation({
    mutationFn: (accept: boolean) => answerCoOrganizerInvite(authFetch, accept),
    onSuccess: (result) => {
      setError('');
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, coOrganizerState: result.state } : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['posts', initiativeId] });
    },
    onError: (err) => setError(describeError(t, err, 'coOrganizer.errorGeneric')),
  });

  return (
    <div
      role="status"
      className="sticky top-2 z-30 bg-note-bg border-2 border-gold text-note-fg rounded-md px-4 py-3 mb-4 shadow-lg"
    >
      <div className="font-display text-base font-semibold mb-1">{t('coOrganizer.inviteHeading')}</div>
      <p className="text-sm mb-1">{t('coOrganizer.inviteBody')}</p>
      <p className="text-sm mb-3">{t('coOrganizer.inviteReserved')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => answer.mutate(true)}
          disabled={answer.isPending}
          className="font-body text-sm rounded-md border border-teal/50 bg-teal/10 text-teal px-3 py-1.5 hover:bg-teal/20 cursor-pointer disabled:opacity-50"
        >
          {t('coOrganizer.acceptCta')}
        </button>
        <button
          type="button"
          onClick={() => answer.mutate(false)}
          disabled={answer.isPending}
          className="font-body text-sm rounded-md border border-border text-muted px-3 py-1.5 hover:text-text cursor-pointer disabled:opacity-50"
        >
          {t('coOrganizer.declineCta')}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-danger-fg text-xs mt-2">
          {error}
        </p>
      )}
    </div>
  );
}
