// For the organizer: one line per member who accepted or declined the invitation to co-organize, naming
// them, until it is dismissed. A dismissal is recorded on the server, so the line stays gone on the
// organizer's other devices.
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { ackCoOrganizerOutcome, getCoOrganizerOutcomes } from '../../api/participants';
import type { CoOrganizerOutcome } from '../../api/types';
import { shownName, useOpenedNames } from '../../crypto/openedNames';

export function CoOrganizerOutcomes({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  useOpenedNames();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['co-organizer-outcomes', initiativeId],
    queryFn: () => getCoOrganizerOutcomes(authFetch, initiativeId),
  });

  const dismiss = useMutation({
    mutationFn: (handle: string) => ackCoOrganizerOutcome(authFetch, initiativeId, handle),
    onSuccess: (_result, handle) => {
      queryClient.setQueryData<{ outcomes: CoOrganizerOutcome[] }>(['co-organizer-outcomes', initiativeId], (old) =>
        old ? { outcomes: old.outcomes.filter((o) => o.handle !== handle) } : old,
      );
    },
  });

  const outcomes = query.data?.outcomes ?? [];
  if (outcomes.length === 0) return null;

  return (
    <>
      {outcomes.map((o, i) => (
        <div
          key={o.handle}
          role="status"
          style={{ top: 8 + i * 4 }}
          className={`sticky z-30 rounded-md border-2 px-4 py-3 mb-4 flex flex-wrap items-center justify-between gap-3 shadow-lg ${
            o.accepted ? 'bg-note-bg border-teal text-note-fg' : 'bg-surface border-border text-muted'
          }`}
        >
          <span className="text-sm">
            {t(o.accepted ? 'coOrganizer.outcomeAccepted' : 'coOrganizer.outcomeDeclined', {
              name: shownName(o.name, o.username, o.handle) ?? o.handle,
            })}
          </span>
          <button
            type="button"
            onClick={() => dismiss.mutate(o.handle)}
            disabled={dismiss.isPending}
            className="font-body text-xs rounded-md border border-border px-2.5 py-1 hover:text-text cursor-pointer disabled:opacity-50"
          >
            {t('coOrganizer.dismissCta')}
          </button>
        </div>
      ))}
    </>
  );
}
