// The meeting card on both dashboards: its time, how many said they will come but never who, and the
// organizers' details, opened on this device when sealed. After its day it becomes a short wrap-up card.
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { EventDetailsText } from '../eventDetails';
import { eventPlace } from '../../crypto/postBinding';
import { MeetingCalendar } from './MeetingCalendar';
import { VerifiedEventCorner } from '../verified/verified';
import { formatDateTime, formatTime } from '../../i18n/dates';
import { isEventOver } from '../eventOver';
import { useStackFold } from '../eventStack/eventStack';
import { FoldedCard } from '../eventStack/FoldedCard';

export function MeetingCard({
  meetingDate,
  meetingEnd,
  committedCount,
  countPart,
  workforceSize = null,
  started,
  meetingDetails,
  meetingDetailsSealed = false,
  clock,
  children,
}: {
  meetingDate: string;
  meetingEnd?: string | null;
  committedCount: number;
  workforceSize?: number | null;
  countPart?: string | null;
  started: boolean;
  meetingDetails?: string | null;
  meetingDetailsSealed?: boolean;
  clock?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const fold = useStackFold();
  const when = meetingEnd
    ? `${formatDateTime(meetingDate)} – ${formatTime(meetingEnd, { hour: 'numeric', minute: '2-digit' })}`
    : formatDateTime(meetingDate);
  const over = isEventOver(meetingDate, meetingEnd);
  const committed = (
    <>
      {workforceSize
        ? t('workforce.meetingCommitted', { count: committedCount, size: workforceSize })
        : t('meeting.committed', { count: committedCount })}
      {countPart && <span className="text-muted"> {countPart}</span>}
    </>
  );

  if (fold?.folded) {
    const art = (
      <>
        <MeetingCalendar date={meetingDate} />
        <VerifiedEventCorner />
      </>
    );
    return over ? (
      <FoldedCard art={art} heading={t('meeting.wasOn', { date: when })} />
    ) : (
      <FoldedCard art={art} heading={t('meeting.scheduledFor', { date: when })} status={committed} tone="green" />
    );
  }

  if (over) {
    return (
      <Card data-tutorial="meeting" className="mb-5">
        <div className="font-display text-base font-semibold">{t('meeting.wasOn', { date: when })}</div>
        {children && <div className="mt-3">{children}</div>}
      </Card>
    );
  }

  return (
    <Card
      data-tutorial="meeting"
      className={`mb-5 ${started ? '' : 'card-attention'}`}
      style={started ? undefined : ({ '--pulse-color': 'var(--color-green)' } as CSSProperties)}
    >
      <div className="flex items-start gap-2.5">
        <div className="relative -ml-3.5 -mt-3.5 w-[86px] shrink-0 sm:w-[108px]">
          <MeetingCalendar date={meetingDate} />
          <VerifiedEventCorner />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-display text-base font-semibold mb-1">
            {t('meeting.scheduledFor', { date: when })}
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1">
            <div className="text-green text-sm" role="status">
              {committed}
            </div>
            {clock}
          </div>
          {meetingDetails && (
            <div className="bg-surface border border-border rounded-md px-3 py-2 mb-3">
              <div className="text-muted text-[11px] uppercase tracking-[0.4px] mb-1">{t('meeting.detailsLabel')}</div>
              <div className="text-[14px] leading-relaxed text-justify whitespace-pre-wrap"><EventDetailsText text={meetingDetails} sealed={meetingDetailsSealed} purpose="meeting-details" place={eventPlace('meeting', meetingDate)} /></div>
            </div>
          )}
          {started && <div className="text-muted text-[13px]">{t('meeting.happening')}</div>}
        </div>
      </div>
      {children && <div className="mt-3">{children}</div>}
    </Card>
  );
}
