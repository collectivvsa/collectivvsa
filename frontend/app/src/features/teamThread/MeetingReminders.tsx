// Cards for the organizer or co-organizer who sent a meeting invitation: its time has passed, the member
// said they can come, and it is not yet marked held. The server lists these for a week after the meeting's
// time.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { getMeetingReminders } from '../../api/noShortcuts';
import { shownName, useOpenedNames } from '../../crypto/openedNames';
import { useTeamThreadOpener } from './teamThreadOpener';

const LOOK_EVERY_MS = 5 * 60_000;

export function MeetingReminders({ initiativeId, enabled }: { initiativeId: string; enabled: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  useOpenedNames();
  const open = useTeamThreadOpener();
  const query = useQuery({
    queryKey: ['meeting-reminders', initiativeId],
    queryFn: () => getMeetingReminders(authFetch, initiativeId),
    enabled,
    refetchInterval: LOOK_EVERY_MS,
  });
  if (!enabled || !open || !query.data) return null;
  return (
    <>
      {query.data.reminders.map((r) => {
        const name = shownName(r.memberSealedName ?? null, r.memberName, r.memberHandle) ?? r.memberHandle;
        return (
          <Card key={r.messageId} className="mb-4" role="status" data-testid="meeting-reminder">
            <div className="font-display text-[15px] font-semibold mb-2">{t('meetingReminder.heading', { name })}</div>
            <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('meetingReminder.body')}</p>
            <Button onClick={() => open({ handle: r.memberHandle, name, messageId: r.messageId })}>{t('meetingReminder.cta')}</Button>
          </Card>
        );
      })}
    </>
  );
}
