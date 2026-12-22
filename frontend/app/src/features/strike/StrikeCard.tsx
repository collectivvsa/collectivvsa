// The strike card on both dashboards: its time, how many committed but never who, and the organizers'
// details, opened on this device when sealed. After its day it becomes a short wrap-up card, unless a
// check-in is open.
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { EventDetailsText } from '../eventDetails';
import { eventPlace } from '../../crypto/postBinding';
import { StrikeMegaphone } from './StrikeMegaphone';
import { VerifiedEventCorner } from '../verified/verified';
import { formatDateTime, formatTime } from '../../i18n/dates';
import { isEventOver } from '../eventOver';
import { useStackFold } from '../eventStack/eventStack';
import { FoldedCard } from '../eventStack/FoldedCard';

export function StrikeCard({
  strikeDate,
  strikeEnd,
  committedCount,
  countPart,
  workforceSize = null,
  started,
  checkinOpen = false,
  strikeDetails,
  strikeDetailsSealed = false,
  clock,
  children,
}: {
  strikeDate: string;
  strikeEnd?: string | null;
  committedCount: number;
  workforceSize?: number | null;
  countPart?: string | null;
  started: boolean;
  checkinOpen?: boolean;
  strikeDetails?: string | null;
  strikeDetailsSealed?: boolean;
  clock?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const fold = useStackFold();
  const when = strikeEnd
    ? `${formatDateTime(strikeDate)} – ${formatTime(strikeEnd, { hour: 'numeric', minute: '2-digit' })}`
    : formatDateTime(strikeDate);
  const over = isEventOver(strikeDate, strikeEnd) && !checkinOpen;
  const committed = (
    <>
      {workforceSize
        ? t('workforce.strikeCommitted', { count: committedCount, size: workforceSize })
        : t('strike.committed', { count: committedCount })}
      {countPart && <span className="text-muted"> {countPart}</span>}
    </>
  );

  if (fold?.folded) {
    const art = (
      <>
        <StrikeMegaphone />
        <VerifiedEventCorner />
      </>
    );
    return over ? (
      <FoldedCard art={art} heading={t('strike.wasOn', { date: when })} />
    ) : (
      <FoldedCard art={art} heading={t('strike.scheduledFor', { date: when })} status={committed} tone="red" />
    );
  }

  if (over) {
    return (
      <Card data-tutorial="strike" className="mb-5">
        <div className="font-display text-base font-semibold">{t('strike.wasOn', { date: when })}</div>
        {children && <div className="mt-3">{children}</div>}
      </Card>
    );
  }

  return (
    <Card
      data-tutorial="strike"
      className="mb-5 card-attention"
      style={{ '--pulse-color': 'var(--color-red)' } as CSSProperties}
    >
      <div className="flex items-start gap-2.5">
        <div className="relative -ml-3.5 -mt-3.5 w-[99px] shrink-0 sm:w-[123px]">
          <StrikeMegaphone />
          <VerifiedEventCorner />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-display text-base font-semibold mb-1">
            {t('strike.scheduledFor', { date: when })}
          </div>
          <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1">
            <div className="text-red text-sm" role="status">
              {committed}
            </div>
            {clock}
          </div>
          {strikeDetails && (
            <div className="bg-surface border border-border rounded-md px-3 py-2 mb-3">
              <div className="text-muted text-[11px] uppercase tracking-[0.4px] mb-1">{t('strike.detailsLabel')}</div>
              <div className="text-[14px] leading-relaxed text-justify whitespace-pre-wrap"><EventDetailsText text={strikeDetails} sealed={strikeDetailsSealed} purpose="strike-details" place={eventPlace('strike', strikeDate)} /></div>
            </div>
          )}
          {started && <div className="text-muted text-[13px]">{t('strike.underway')}</div>}
        </div>
      </div>
      {children && <div className="mt-3">{children}</div>}
    </Card>
  );
}
