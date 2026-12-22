// The verified-only strike, meeting and structure test, for the Verified chat's readers only: the
// organizers and the members verified in person. Each is the group's own card on the verified routes, and
// the strike has its own check-in, kept apart from the group's.
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { getVerifiedEvents, verifiedEventsKey } from '../../api/verifiedEvents';
import { StrikeCard } from '../strike/StrikeCard';
import { StrikeShifts } from '../strike/StrikeShifts';
import { StrikeControls } from '../strike/StrikeControls';
import { Checkin as LeadCheckin } from '../organizer/Checkin';
import { Checkin as MemberCheckin } from '../participant/Checkin';
import { MeetingCard } from '../meeting/MeetingCard';
import { MeetingControls } from '../meeting/MeetingControls';
import { CommitToStrike } from '../participant/CommitToStrike';
import { CommitToMeeting } from '../participant/CommitToMeeting';
import { MajorityTestCard } from '../majorityTest/MajorityTestCard';
import { VerifiedEventProvider } from './eventChannel';
import { StackItem } from '../eventStack/eventStack';
import { CountsClock } from '../../components/CountsClock';
import { isEventWindowOpen } from '../eventOver';

export function VerifiedEventsCards({
  initiativeId,
  enabled,
  isLead,
  windingDown,
  title,
}: {
  initiativeId: string;
  title: string;
  enabled: boolean;
  isLead: boolean;
  windingDown: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  // The events are asked for only when this reader is in the Verified chat, and again each minute.
  const query = useQuery({
    queryKey: verifiedEventsKey(initiativeId),
    queryFn: () => getVerifiedEvents(authFetch, initiativeId),
    enabled,
    refetchInterval: 60_000,
  });
  const events = query.data;
  if (!enabled || !events) return null;

  const badge = (
    <p className="text-[13px] font-semibold text-success-fg bg-success-bg border border-green/40 rounded-md px-3 py-1.5 mb-2" data-testid="verified-event-badge">
      {t('verifiedEvents.badge')}
    </p>
  );
  const started = (iso: string) => Date.now() >= new Date(iso).getTime();

  return (
    <VerifiedEventProvider>
      {events.strike && (
        <StackItem
          id="verified-strike"
          urgent={(events.strike.checkinActive ?? false) || isEventWindowOpen(events.strike.at, events.strike.end)}
        >
        <div data-testid="verified-strike">
          <StrikeCard
            strikeDate={events.strike.at}
            strikeEnd={events.strike.end}
            committedCount={events.strike.committedCount}
            started={started(events.strike.at)}
            strikeDetails={events.strike.details}
            strikeDetailsSealed={events.strike.detailsSealed === true}
            clock={<CountsClock initiativeId={initiativeId} />}
          >
            {badge}
            {isLead && (
              <LeadCheckin
                initiativeId={initiativeId}
                title={title}
                checkinActive={events.strike.checkinActive ?? false}
                checkedInCount={events.strike.checkedInCount ?? 0}
                strikeDate={events.strike.at}
                strikeEnd={events.strike.end}
                windingDown={windingDown}
              />
            )}
            {events.strike.checkinActive && !windingDown && (
              <MemberCheckin embedded flush={isLead} session={`verified:${events.strike.checkinSession ?? ''}`} />
            )}
            <StrikeShifts initiativeId={initiativeId} scope="verified" strikeStart={events.strike.at} strikeEnd={events.strike.end} windingDown={windingDown} />
            {isLead ? (
              <div className="border-t border-border pt-4">
                <StrikeControls
                  initiativeId={initiativeId}
                  leading={
                    !started(events.strike.at) ? (
                      <CommitToStrike initiativeId={initiativeId} committed={events.strike.mine.committed} compact windingDown={windingDown} />
                    ) : undefined
                  }
                />
              </div>
            ) : (
              !started(events.strike.at) && <CommitToStrike initiativeId={initiativeId} committed={events.strike.mine.committed} windingDown={windingDown} />
            )}
          </StrikeCard>
        </div>
        </StackItem>
      )}
      {events.meeting && (
        <StackItem id="verified-meeting" urgent={isEventWindowOpen(events.meeting.at, events.meeting.end)}>
        <div data-testid="verified-meeting">
          <MeetingCard
            meetingDate={events.meeting.at}
            meetingEnd={events.meeting.end}
            committedCount={events.meeting.committedCount}
            started={started(events.meeting.at)}
            meetingDetails={events.meeting.details}
            meetingDetailsSealed={events.meeting.detailsSealed === true}
            clock={<CountsClock initiativeId={initiativeId} />}
          >
            {badge}
            {isLead ? (
              <MeetingControls
                initiativeId={initiativeId}
                leading={
                  !started(events.meeting.at) ? (
                    <CommitToMeeting initiativeId={initiativeId} committed={events.meeting.mine.committed} compact windingDown={windingDown} />
                  ) : undefined
                }
              />
            ) : (
              !started(events.meeting.at) && <CommitToMeeting initiativeId={initiativeId} committed={events.meeting.mine.committed} windingDown={windingDown} />
            )}
          </MeetingCard>
        </div>
        </StackItem>
      )}
      {events.test && (
        <StackItem id="verified-test" urgent={isEventWindowOpen(events.test.date)}>
        <div data-testid="verified-test">
          <MajorityTestCard
            initiativeId={initiativeId}
            test={{
              action: events.test.action,
              ...(events.test.actionSealed ? { actionSealed: true as const } : {}),
              date: events.test.date,
              targetPct: events.test.targetPct,
              workforceSize: events.test.workforceSize,
            }}
            committedCount={events.test.committedCount}
            tookPartCount={events.test.tookPartCount}
            self={{ testCommitted: events.test.mine.committed, testTookPart: events.test.mine.tookPart }}
            isLead={isLead}
            windingDown={windingDown}
            badge={badge}
          />
        </div>
        </StackItem>
      )}
    </VerifiedEventProvider>
  );
}
