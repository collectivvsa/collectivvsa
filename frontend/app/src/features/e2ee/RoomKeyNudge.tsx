// Cards on the organizers' dashboards saying the room key still has to be handed over, which take each
// person to the word check. Each card goes once the key has been handed over.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { getRoomKeys } from '../../api/roomKeys';
import { shownName, useOpenedNames } from '../../crypto/openedNames';

const LOOK_EVERY_MS = 30_000;
const QUIET_LOOK_EVERY_MS = 120_000;

export function RoomKeyNudge({
  initiativeId,
  seat,
  onCompare,
  onGive,
}: {
  initiativeId: string;
  seat: Seat;
  onCompare: () => void;
  onGive: (handle: string) => void;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const { authFetch } = useAuth();
  const query = useQuery({
    queryKey: ['room-key-nudge', initiativeId],
    queryFn: () => getRoomKeys(authFetch, initiativeId),
    refetchInterval: (q) => (q.state.data && nudges(q.state.data).any ? LOOK_EVERY_MS : QUIET_LOOK_EVERY_MS),
  });
  if (!query.data) return null;
  const { mine, waiting } = nudges(query.data);
  const organizer = seat === 'organizer';
  if (!mine && waiting.length === 0) return null;

  return (
    <>
      {mine && (
        <Card className="mb-4" role="status" data-testid="room-key-nudge-mine">
          <div className="font-display text-[15px] font-semibold mb-2">
            {t(organizer ? 'roomKeyNudge.organizerHeading' : 'roomKeyNudge.mineHeading')}
          </div>
          <p className="mb-3 text-[13px] leading-relaxed text-muted">{t(organizer ? 'roomKeyNudge.organizerBody' : 'roomKeyNudge.mineBody')}</p>
          <Button onClick={onCompare}>{t('roomKeyCheck.compareCta')}</Button>
        </Card>
      )}
      {waiting.map((w) => (
        <Card key={w.handle} className="mb-4" role="status" data-testid="room-key-nudge-lead">
          <div className="font-display text-[15px] font-semibold mb-2">
            {t('roomKeyNudge.leadHeading', { name: shownName(w.name ?? null, w.username, w.handle) ?? `@${w.handle}` })}
          </div>
          <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('roomKeyNudge.leadBody')}</p>
          <Button onClick={() => onGive(w.handle)}>{t('roomKeyCheck.giveCta')}</Button>
        </Card>
      ))}
    </>
  );
}

export type Seat = 'organizer' | 'coOrganizer';

// A card for oneself when one's app holds no copy of the room key while someone can hand it over, and one
// per co-organizer still waiting, shown only to an app holding a live key.
export function nudges(s: Awaited<ReturnType<typeof getRoomKeys>>) {
  const holds = s.grants.some((g) => s.liveEpochs.includes(g.epoch));
  const mine = s.grants.length === 0 && s.liveEpochs.length > 0;
  const waiting = holds ? (s.waitingLeads ?? []) : [];
  return { mine, waiting, any: mine || waiting.length > 0 };
}
