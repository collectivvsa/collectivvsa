// The notice telling a member their co-organizer role was removed, shown until dismissed. Dismissing
// clears the flag on the server, so it does not return on another device. It gives no reason.
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { ackCoOrganizerRevoked } from '../../api/participants';
import type { ParticipantSelf } from '../../api/types';

export function CoOrganizerRevoked() {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();

  const dismiss = useMutation({
    mutationFn: () => ackCoOrganizerRevoked(authFetch),
    onSuccess: () => {
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, coOrganizerRevokedUnseen: false } : old,
      );
    },
  });

  return (
    <div
      role="status"
      className="sticky top-2 z-30 bg-surface border-2 border-border rounded-md px-4 py-3 mb-4 shadow-lg"
    >
      <div className="font-display text-base font-semibold mb-1">{t('coOrganizer.revokedHeading')}</div>
      <p className="text-muted text-sm mb-3">{t('coOrganizer.revokedBody')}</p>
      <button
        type="button"
        onClick={() => dismiss.mutate()}
        disabled={dismiss.isPending}
        className="font-body text-sm rounded-md border border-border px-3 py-1.5 hover:text-text cursor-pointer disabled:opacity-50"
      >
        {t('coOrganizer.dismissCta')}
      </button>
    </div>
  );
}
