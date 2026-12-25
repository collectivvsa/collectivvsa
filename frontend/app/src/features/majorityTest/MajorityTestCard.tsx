// The structure test card: an action the group sets out to do by a date, with a target share of the
// workforce. Each member answers privately, first whether they are in, then whether they did it. Everyone
// sees only totals.
import { feedLeadWords } from '../feed/sealedComposer';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card } from '../../components/ui';
import { CountsClock } from '../../components/CountsClock';
import { VerifiedEventCorner } from '../verified/verified';
import { StructureTestMark } from './StructureTestMark';
import { OpenedText } from '../eventDetails';
import { eventPlace } from '../../crypto/postBinding';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';
import { cancelMajorityTest, commitToTest, completeMajorityTest, setTookPart, withdrawFromTest } from '../../api/noShortcuts';
import { prependPostIfNew } from '../../api/postsCache';
import { answerVerifiedEvent, endVerifiedEvent } from '../../api/verifiedEvents';
import { endVerifiedEventHere, refreshVerifiedEvents, useVerifiedEvent } from '../verified/eventChannel';
import { useShowPost } from '../feed/postFocus';
import type { InitiativeSummary, MajorityTestSummary, ParticipantSelf } from '../../api/types';
import { formatDateTime } from '../../i18n/dates';
import { useStackFold } from '../eventStack/eventStack';
import { FoldedCard } from '../eventStack/FoldedCard';

export function MajorityTestCard({
  initiativeId,
  test,
  committedCount,
  tookPartCount,
  self,
  isLead,
  windingDown,
  badge,
}: {
  initiativeId: string;
  test: MajorityTestSummary;
  committedCount: number;
  tookPartCount: number;
  self: Pick<ParticipantSelf, 'testCommitted' | 'testTookPart'> | undefined;
  isLead: boolean;
  windingDown: boolean;
  badge?: ReactNode;
}) {
  const { t } = useTranslation();
  const fold = useStackFold();
  const past = new Date(test.date).getTime() <= Date.now();
  const size = test.workforceSize;

  if (fold?.folded) {
    return (
      <FoldedCard
        art={<StructureTestMark corner={(top) => <VerifiedEventCorner top={top} />} />}
        heading={t('majorityTest.cardHeading')}
        status={t('majorityTest.inCount', { count: committedCount, size })}
        tone="olive"
      />
    );
  }

  return (
    <Card
      data-testid="majority-test-card"
      className={`mb-5 ${past ? '' : 'card-attention'}`}
      style={past ? undefined : ({ '--pulse-color': 'var(--color-olive)' } as CSSProperties)}
    >
      <div className="flex items-start gap-2.5">
        <StructureTestMark corner={(top) => <VerifiedEventCorner top={top} />} />
        <div className="flex-1 min-w-0">
          <h3 className="font-display text-base font-semibold mb-1">{t('majorityTest.cardHeading')}</h3>
          <p className="text-[15px] font-semibold break-words">
            <OpenedText text={test.action} sealed={test.actionSealed === true} purpose="test-action" place={eventPlace('test', test.date)} links={false} />
          </p>
          <p className="text-muted text-xs mt-0.5 mb-2">{t('majorityTest.by', { date: formatDateTime(test.date) })}</p>
          <p className="text-[13px] mb-1">{t('majorityTest.target', { target: test.targetPct, size })}</p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <div className="text-olive text-sm" role="status">
              <p data-testid="test-in-count">{t('majorityTest.inCount', { count: committedCount, size })}</p>
              {past && <p data-testid="test-took-part-count">{t('majorityTest.tookPartCount', { count: tookPartCount })}</p>}
            </div>
            <CountsClock initiativeId={initiativeId} />
          </div>
        </div>
      </div>
      {badge && <div className="mt-3">{badge}</div>}
      <p className="text-muted text-[11px] mt-3 mb-3">{t('majorityTest.privacy')}</p>
      {self && (
        <MemberAnswer initiativeId={initiativeId} past={past} committed={self.testCommitted ?? false} tookPart={self.testTookPart ?? false} windingDown={windingDown} />
      )}
      {isLead && (
        <div className="mt-4 border-t border-border pt-3">
          <LeadTestControls initiativeId={initiativeId} />
        </div>
      )}
    </Card>
  );
}

// The reader's own answer: whether they are in, before the date, and whether they did it, after. While a
// policy acceptance is owed, an answer can be taken back but not given.
function MemberAnswer({
  initiativeId,
  past,
  committed,
  tookPart,
  windingDown,
}: {
  initiativeId: string;
  past: boolean;
  committed: boolean;
  tookPart: boolean;
  windingDown: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const onError = (err: unknown) => setError(describeError(t, err, 'organizerFeed.errorGeneric'));

  const verified = useVerifiedEvent();
  const step1 = useMutation({
    mutationFn: () =>
      verified
        ? answerVerifiedEvent(authFetch, initiativeId, 'test', { committed: !committed }).then((r) => ({ committed: r.committed ?? !committed, count: r.count }))
        : committed ? withdrawFromTest(authFetch, initiativeId) : commitToTest(authFetch, initiativeId),
    onSuccess: (r) => {
      if (verified) {
        refreshVerifiedEvents(queryClient, initiativeId);
        setError('');
        return;
      }
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) => (old ? { ...old, testCommitted: r.committed } : old));
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) => (old ? { ...old, testCommittedCount: r.count } : old));
      setError('');
    },
    onError,
  });
  const step2 = useMutation({
    mutationFn: () =>
      verified
        ? answerVerifiedEvent(authFetch, initiativeId, 'test', { tookPart: !tookPart }).then((r) => ({ tookPart: r.tookPart ?? !tookPart, count: r.count }))
        : setTookPart(authFetch, initiativeId, !tookPart),
    onSuccess: (r) => {
      if (verified) {
        refreshVerifiedEvents(queryClient, initiativeId);
        setError('');
        return;
      }
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) => (old ? { ...old, testTookPart: r.tookPart } : old));
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) => (old ? { ...old, testTookPartCount: r.count } : old));
      setError('');
    },
    onError,
  });

  const showStep1 = !past && (committed || !windingDown);
  const showStep2 = past && (tookPart || !windingDown);
  if (!showStep1 && !showStep2) return null;
  return (
    <div>
      {error && (
        <p role="alert" className="text-danger-fg text-xs mb-2">
          {error}
        </p>
      )}
      {showStep1 && (
        <Button variant={committed ? 'secondary' : 'primary'} onClick={() => step1.mutate()} disabled={step1.isPending}>
          {committed ? t('majorityTest.inDone') : t('majorityTest.inCta')}
        </Button>
      )}
      {showStep2 && (
        <Button variant={tookPart ? 'secondary' : 'primary'} onClick={() => step2.mutate()} disabled={step2.isPending}>
          {tookPart ? t('majorityTest.didDone') : t('majorityTest.didCta')}
        </Button>
      )}
    </div>
  );
}

type Ending = 'complete' | 'cancel';

// The organizers mark the test done or cancel it, with words sealed in the browser. The outcome is posted
// to the feed, or to the Verified chat for a verified-only test.
function LeadTestControls({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [ending, setEnding] = useState<Ending | null>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const verified = useVerifiedEvent();
  const showPost = useShowPost();
  const mutation = useMutation({
    mutationFn: async () =>
      verified
        ? endVerifiedEvent(authFetch, initiativeId, 'test', ending === 'cancel' ? 'cancel' : 'complete', await feedLeadWords(initiativeId, text.trim(), { kind: 'test', outcome: ending === 'cancel' ? 'cancelled' : 'completed' }, 'verified'))
        : ending === 'cancel'
          ? cancelMajorityTest(authFetch, initiativeId, await feedLeadWords(initiativeId, text.trim(), { kind: 'test', outcome: 'cancelled' }))
          : completeMajorityTest(authFetch, initiativeId, await feedLeadWords(initiativeId, text.trim(), { kind: 'test', outcome: 'completed' })),
    onSuccess: (result) => {
      if (verified) {
        prependPostIfNew(queryClient, initiativeId, result.post, 'verified');
        endVerifiedEventHere(queryClient, initiativeId, 'test');
        showPost?.(result.post, 'verified');
        return;
      }
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
        old ? { ...old, majorityTest: null, testCommittedCount: 0, testTookPartCount: 0 } : old,
      );
      prependPostIfNew(queryClient, initiativeId, result.post);
      void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['participation', initiativeId] });
      showPost?.(result.post, 'feed');
    },
    onError: (err) => setError(sealingLockedMessage(t, err) ?? describeError(t, err, 'organizerFeed.errorGeneric')),
  });

  if (ending === null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => { setEnding('complete'); setText(''); setError(''); }}>
          {t('majorityTest.completeCta')}
        </Button>
        <button
          type="button"
          onClick={() => { setEnding('cancel'); setText(''); setError(''); }}
          className="font-body text-sm px-[18px] py-2.5 rounded-md border border-border text-red cursor-pointer hover:opacity-85"
        >
          {t('majorityTest.cancelCta')}
        </button>
      </div>
    );
  }

  return (
    <div>
      <label htmlFor="test-end-text" className="block font-body text-muted text-xs tracking-[0.4px] uppercase mb-1.5">
        {ending === 'cancel' ? t('majorityTest.cancelLabel') : t('majorityTest.completeLabel')}
      </label>
      <textarea
        id="test-end-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        maxLength={2000}
        className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
      />
      <p className="text-muted text-[11px] mt-1 mb-3">{t('majorityTest.controlsHint')}</p>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
          {error}
        </div>
      )}
      <div className="flex gap-3 items-center">
        <Button
          variant={ending === 'cancel' ? 'danger' : 'primary'}
          onClick={() => { if (text.trim()) mutation.mutate(); }}
          disabled={mutation.isPending || !text.trim()}
        >
          {mutation.isPending ? t('meetingControls.busy') : ending === 'cancel' ? t('meetingControls.cancelConfirm') : t('meetingControls.completeConfirm')}
        </Button>
        <button
          type="button"
          onClick={() => { setEnding(null); setText(''); setError(''); }}
          disabled={mutation.isPending}
          className="bg-transparent border-none text-muted text-sm cursor-pointer hover:text-text"
        >
          {t('meetingControls.back')}
        </button>
      </div>
    </div>
  );
}
