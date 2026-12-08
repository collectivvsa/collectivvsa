// Shown to the organizer and every co-organizer: a former organizer's request to rejoin as a member with
// their retired organizer key, naming them, saying how they proved it and when it takes effect. It cannot
// be dismissed while pending.
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { useAuth } from '../../auth/AuthContext';
import { getOrganizerReturns, stopOrganizerReturn, type OrganizerReturnRequest } from '../../api/initiatives';
import { formatDateTime } from '../../i18n/dates';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';

const POLL_MS = 5 * 60 * 1000;

export function ReturnRequestsNotice({ initiativeId, enabled }: { initiativeId: string; enabled: boolean }) {
  const { t } = useTranslation();
  useOpenedNames();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();

  const state = useQuery({
    queryKey: ['organizer-returns', initiativeId],
    queryFn: () => getOrganizerReturns(authFetch, initiativeId),
    enabled,
    refetchInterval: POLL_MS,
    retry: false,
  });
  // Any of the organizers can stop a request. Stopping sends only the request's id.
  const stop = useMutation({
    mutationFn: (returnId: string) => stopOrganizerReturn(authFetch, initiativeId, returnId),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['organizer-returns', initiativeId] }),
  });

  const requests = enabled ? state.data?.requests ?? [] : [];
  if (requests.length === 0) return null;

  const proofLine = (r: OrganizerReturnRequest) =>
    r.method === 'work'
      ? t('returnRequests.provedWork')
      : r.method === 'contact'
        ? t('returnRequests.provedContact')
        : t('returnRequests.provedKeyOnly');

  return (
    <>
      {requests.map((r) => (
        <div
          key={r.id}
          role="alert"
          className="mb-4 rounded-md border-2 border-red/60 bg-danger-bg px-4 py-3 text-danger-fg shadow-[3px_3px_0_var(--color-border)]"
        >
          <div className="flex items-start gap-3">
            <NoteMark name="key1" className="mt-0.5 h-8 w-auto shrink-0" fill="var(--mark-red)" shadow="var(--mark-shadow)" />
            <div className="min-w-0">
              <div className="mb-1 font-display text-[15px] font-semibold">{t('returnRequests.heading')}</div>
              <p className="mb-2 text-[13px] leading-relaxed">
                {t('returnRequests.body', { name: shownName(r.sealedName, r.name, ON_RECORD) ?? '', when: formatDateTime(new Date(r.eligibleAt)) })}
              </p>
              <p className="mb-2 text-[12px] leading-relaxed">{proofLine(r)}</p>
              <div className="mt-1 border-t border-danger-fg/30 pt-3">
                <p className="mb-3 text-[12px] leading-relaxed">{t('returnRequests.whatToDo')}</p>
                <Button variant="secondary" onClick={() => stop.mutate(r.id)} disabled={stop.isPending}>
                  {stop.isPending && stop.variables === r.id ? t('returnRequests.stoppingBusy') : t('returnRequests.stopCta')}
                </Button>
                {stop.isError && stop.variables === r.id && (
                  <p className="mt-2 text-[12px] leading-relaxed">{t('returnRequests.actionFailed')}</p>
                )}
              </div>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}
