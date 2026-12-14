// For a co-organizer, on the Manage tab: the card that asks for the organizer seat to be moved, through a
// waiting period the organizers can all see, when the organizer has gone quiet. It needs at least two
// co-organizers, and the button sends only the request.
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { getOrganizerReissue, requestOrganizerReissue } from '../../api/initiatives';
import { REISSUE_NOTICE_ID } from './ReissueNotice';

export function ReissueSetting({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();

  const state = useQuery({
    queryKey: ['organizer-reissue', initiativeId],
    queryFn: () => getOrganizerReissue(authFetch, initiativeId),
    retry: false,
  });
  const ask = useMutation({
    mutationFn: () => requestOrganizerReissue(authFetch, initiativeId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['organizer-reissue', initiativeId] });
      requestAnimationFrame(() => {
        try {
          document.getElementById(REISSUE_NOTICE_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch {
        }
      });
    },
  });

  const data = state.data;
  if (!data) return null;
  if (data.request) return null;

  const enoughLeads = data.coOrganizerCount >= 2;

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="mb-2 font-display text-[15px] font-semibold">{t('reissue.settingsHeading')}</div>
          <p className="mb-2 text-[13px] leading-relaxed text-muted">
            {t('reissue.settingsBody', { days: data.windowDays })}
          </p>
          {!enoughLeads && (
            <p className="text-[13px] leading-relaxed text-text">{t('reissue.settingsNeedsTwo')}</p>
          )}
        </div>
        <NoteMark
          name="lock"
          className="shrink-0"
          fill="var(--mark-neutral)"
          shadow="var(--mark-shadow)"
          {...cardMark('lock')}
        />
      </div>
      <div className="mb-3" />
      <Button variant="secondary" onClick={() => ask.mutate()} disabled={!enoughLeads || ask.isPending}>
        {ask.isPending ? t('reissue.askingBusy') : t('reissue.askCta')}
      </Button>
      {ask.isError && <p className="mt-2 text-[12px] leading-relaxed text-danger-fg">{t('reissue.actionFailed')}</p>}
    </Card>
  );
}
