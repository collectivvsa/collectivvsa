// A private meeting in a member's conversation with the organizing team: when, in person or virtual,
// where, and the note. The member answers until it starts, and the team can mark it held.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { Linkify } from '../../components/Linkify';
import { formatDateTime } from '../../i18n/dates';
import type { TeamMeeting } from '../../api/noShortcuts';

export function MeetingCard({
  meeting,
  note,
  side,
  memberName,
  onAnswer,
  onMarkHeld,
  busy,
  heldExtra,
}: {
  meeting: TeamMeeting;
  note: string;
  side: 'member' | 'lead';
  memberName?: string;
  onAnswer?: (answer: 'yes' | 'no') => void;
  onMarkHeld?: (held: boolean) => void;
  busy?: boolean;
  heldExtra?: ReactNode;
}) {
  const { t } = useTranslation();
  const [changing, setChanging] = useState(false);
  const started = Date.parse(meeting.at) <= Date.now();
  const linkClass = 'bg-transparent border-none text-teal text-xs underline cursor-pointer px-0 disabled:opacity-50';

  const answerButtons = (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" disabled={busy} onClick={() => { onAnswer?.('yes'); setChanging(false); }}>
        {t('meetings.canCome')}
      </Button>
      <Button variant="secondary" disabled={busy} onClick={() => { onAnswer?.('no'); setChanging(false); }}>
        {t('meetings.cannotCome')}
      </Button>
    </div>
  );

  function memberSide() {
    if (meeting.heldAt) return <p className="text-sm">{t('meetings.heldForMember')}</p>;
    const said = meeting.rsvp === 'yes' ? t('meetings.youCanCome') : meeting.rsvp === 'no' ? t('meetings.youCannotCome') : null;
    if (started) return <p className="text-sm">{said ?? t('meetings.noAnswer')}</p>;
    if (!said || changing) return answerButtons;
    return (
      <p className="text-sm flex flex-wrap items-baseline gap-x-3">
        <span>{said}</span>
        <button type="button" className={linkClass} disabled={busy} onClick={() => setChanging(true)}>
          {t('meetings.changeAnswer')}
        </button>
      </p>
    );
  }

  // The organizing team sees the member's answer, and can mark the meeting held once its time has passed
  // and the member said they can come.
  function leadSide() {
    const name = memberName ?? '';
    const answer =
      meeting.rsvp === 'yes'
        ? t('meetings.theyCanCome', { username: name })
        : meeting.rsvp === 'no'
          ? t('meetings.theyCannotCome', { username: name })
          : t('meetings.noAnswer');
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">{answer}</p>
        {meeting.heldAt ? (
          <p className="text-sm flex flex-wrap items-baseline gap-x-3">
            <span className="font-semibold">{t('meetings.held')}</span>
            <button type="button" className={linkClass} disabled={busy} onClick={() => onMarkHeld?.(false)}>
              {t('meetings.undoHeld')}
            </button>
          </p>
        ) : null}
        {meeting.heldAt ? heldExtra : started && meeting.rsvp === 'yes' ? (
          <div>
            <Button variant="secondary" disabled={busy} onClick={() => onMarkHeld?.(true)}>
              {t('meetings.markHeld')}
            </Button>
            <p className="text-muted text-[11px] mt-1">{t('meetings.markHeldHint')}</p>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="meeting-card">
      <div className="flex items-center gap-2">
        <NoteMark name="pin" fill="var(--mark-neutral)" secondaryFill="var(--color-gold)" size={22} className="shrink-0" />
        <span className="font-display font-semibold text-[15px]">{t('meetings.cardHeading')}</span>
      </div>
      <p className="text-sm font-semibold">
        {formatDateTime(meeting.at, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}
      </p>
      {meeting.placeState ? (
        meeting.placeState !== 'pending' && (
          <p className="text-sm text-muted">{t(meeting.placeState === 'locked' ? 'inviteWords.lockedMessage' : 'feed.sealedUnreadable')}</p>
        )
      ) : (
        <div className="text-sm">
          <Linkify text={meeting.mode === 'virtual' ? t('meetings.virtualAt', { where: meeting.where }) : t('meetings.inPersonAt', { where: meeting.where })} />
        </div>
      )}
      {note && (
        <div className="text-sm">
          <Linkify text={note} />
        </div>
      )}
      <div className="border-t border-border/40 pt-2">{side === 'member' ? memberSide() : leadSide()}</div>
    </div>
  );
}
