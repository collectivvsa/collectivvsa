// A card on a member's dashboard while a meeting invitation from the organizing team waits for their
// answer. It shows no time, place or name, and stores nothing.
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { getMyTeamThread, type TeamMessage } from '../../api/noShortcuts';

const LOOK_EVERY_MS = 5 * 60_000;

export function MeetingInvites({
  initiativeId,
  enabled,
  refreshKey = 0,
  onOpen,
}: {
  initiativeId: string;
  enabled: boolean;
  refreshKey?: number;
  onOpen: (messageId?: string) => void;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const query = useQuery({
    queryKey: ['meeting-invites', initiativeId],
    queryFn: () => getMyTeamThread(authFetch, initiativeId),
    enabled,
    refetchInterval: LOOK_EVERY_MS,
  });
  const { refetch } = query;
  useEffect(() => {
    if (enabled && refreshKey > 0) void refetch();
  }, [enabled, refreshKey, refetch]);
  const waiting = enabled && query.data ? waitingInvitation(query.data, Date.now()) : undefined;
  if (!waiting) return null;
  return (
    <Card className="mb-4" role="status" data-testid="meeting-invite">
      <div className="font-display text-[15px] font-semibold mb-2">{t('meetingInvite.heading')}</div>
      <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('meetingInvite.body')}</p>
      <Button onClick={() => onOpen(waiting.id)}>{t('meetingReminder.cta')}</Button>
    </Card>
  );
}

const isWaiting = (m: TeamMessage, now: number) => m.meeting != null && m.meeting.rsvp == null && !m.meeting.heldAt && Date.parse(m.meeting.at) > now;

export function waitingInvitation(messages: readonly TeamMessage[], now: number): TeamMessage | undefined {
  return messages.find((m) => isWaiting(m, now));
}

export function awaitsAnswer(messages: readonly TeamMessage[], now: number): boolean {
  return messages.some((m) => isWaiting(m, now));
}
