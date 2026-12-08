// In the organizers' room, under a team meeting's post: when, how and where, each organizer's answer by
// name, and the reader's own answer, which can be changed until the meeting starts. An answer sends only
// yes or no.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { Linkify } from '../../components/Linkify';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { answerRoomMeeting } from '../../api/posts';
import { replacePostInCache } from '../../api/postsCache';
import type { Post, RoomMeetingView } from '../../api/types';
import { formatDateTime } from '../../i18n/dates';
import { openedText, useOpenedTexts } from '../../crypto/openedTexts';
import { NO_BINDING } from '../../crypto/postText';
import { historyBinding, meetingPlaceBinding } from '../../crypto/postBinding';
import { NotSealedLine, plainFieldWhereNoneShould } from '../e2ee/PostSealNote';
import { shownName, useOpenedNames } from '../../crypto/openedNames';

export function RoomMeetingCard({ initiativeId, post, meeting }: { initiativeId: string; post: Post; meeting: RoomMeetingView }) {
  const { t } = useTranslation();
  useOpenedNames();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState('');
  const started = new Date(meeting.at).getTime() <= Date.now();
  const answer = useMutation({
    mutationFn: (value: 'yes' | 'no') => answerRoomMeeting(authFetch, post.id, value),
    onSuccess: (res) => {
      replacePostInCache(queryClient, initiativeId, { ...post, roomMeeting: res.roomMeeting }, 'room');
      setChanging(false);
      setError('');
    },
    onError: (err) => setError(describeError(t, err, 'organizerFeed.errorGeneric')),
  });
  // The place opens with the room key, and only for this meeting's time. Each name is shown once it opens
  // and checks, and otherwise the handle.
  useOpenedTexts();
  const history = meeting.whereHistory ? historyBinding({ historySealed: true, createdAt: post.createdAt }) : {};
  const opened = meeting.whereSealed ? openedText(meeting.where, 'meeting-details', { ...NO_BINDING, place: meetingPlaceBinding(meeting.at), ...history }, undefined, 'leads') : null;
  const place = !opened
    ? meeting.where
    : opened.state === 'open'
      ? opened.text
      : opened.state === 'locked' ? t('inviteWords.lockedMessage') : opened.state === 'unreadable' ? t('feed.sealedUnreadable') : '';
  const where = meeting.mode === 'virtual' ? t('meetings.virtualAt', { where: place }) : t('meetings.inPersonAt', { where: place });
  const asking = !started && (meeting.mine === null || changing);

  return (
    <div className="mt-2 rounded-md border border-border bg-bg px-3 py-2 text-[14px]" data-testid="room-meeting">
      <div className="font-display font-semibold">{t('meetings.cardHeading')}</div>
      <div>{formatDateTime(meeting.at)}</div>
      <div className="break-words">
        <Linkify text={where} />
      </div>
      {plainFieldWhereNoneShould(meeting.where, meeting.whereSealed === true, post.createdAt) && <NotSealedLine testId="room-meeting-not-sealed" />}
      {meeting.whereHistory && !post.historySealed && opened?.state === 'open' && (
        <div className="text-muted text-[12px]" data-testid="room-meeting-history-sealed">{t('feed.historySealed')}</div>
      )}
      <ul className="mt-2 flex flex-col gap-0.5 text-[13px]">
        {meeting.answers.length === 0 && <li className="text-muted">{t('meetings.noAnswer')}</li>}
        {meeting.answers.map((a) => (
          <li key={a.handle}>
            {a.answer === 'yes'
              ? t('meetings.theyCanCome', { username: shownName(a.sealedName, a.name, a.handle) ?? a.handle })
              : t('meetings.theyCannotCome', { username: shownName(a.sealedName, a.name, a.handle) ?? a.handle })}
          </li>
        ))}
      </ul>
      {asking ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button onClick={() => answer.mutate('yes')} disabled={answer.isPending}>
            {t('meetings.canCome')}
          </Button>
          <Button variant="secondary" onClick={() => answer.mutate('no')} disabled={answer.isPending}>
            {t('meetings.cannotCome')}
          </Button>
        </div>
      ) : (
        meeting.mine !== null && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 text-[13px]">
            <span className="font-semibold">{meeting.mine === 'yes' ? t('meetings.youCanCome') : t('meetings.youCannotCome')}</span>
            {!started && (
              <button type="button" onClick={() => setChanging(true)} className="bg-transparent border-none p-0 text-teal text-xs underline cursor-pointer">
                {t('meetings.changeAnswer')}
              </button>
            )}
          </div>
        )
      )}
      {error && (
        <p role="alert" className="text-danger-fg text-xs mt-1">
          {error}
        </p>
      )}
    </div>
  );
}
