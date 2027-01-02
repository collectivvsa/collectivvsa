// The group key on both dashboards: opens the member's copies, makes a first key when there is none, asks
// with the invite words, hands the key to waiting newcomers, renews it when due, and shows the words box
// or the wait.
import { afterReset } from '../../crypto/afterReset';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button, Card, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { formatTime } from '../../i18n/dates';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { ApiError, describeError } from '../../api/client';
import { accountHasKey, reopenMemberKey, reopenSecretFrom } from '../../auth/reopenKey';
import { dropKeyWithoutSecondHalf, heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import { SecondHalfMissingError } from '../../crypto/secondHalf';
import {
  askWithHeldWords,
  askWithWords,
  groupCreatedSealedHere,
  handOverWaiting,
  loadGroupKeys,
  makeFirstGroupKey,
  nextHandOverMark,
  renewGroupKey,
  askForNextInAdvance,
  startFreshGroupKey,
} from '../../crypto/groupKeyStore';
import { expectedArrival, nextHandOverDelay, notifyKeyArrived, waitingCheckDelay } from './keyWait';
import { inviteWords, parseInviteWords } from '../../crypto/inviteWords';
import { dropPendingInviteWords, peekPendingInviteWords } from '../../crypto/pendingInviteWords';

import { setVisibleInterval, setVisibleTimeout } from '../../lib/visibleTimers';
import { onLookForKeys } from './lookForKeys';

const KEY_WAIT_MS = 500;
const KEY_WAIT_TRIES = 40;
const WAITING_CHECK_EVERY_MS = 60_000;
const UP_TO_DATE_CHECK_EVERY_MS = 5 * 60_000;

type View = 'quiet' | 'words' | 'refused' | 'waiting' | 'password' | 'restart';

function useScrolledPast(ref: RefObject<HTMLElement | null>, watch: string): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, watch]);
  return past;
}

function PinnedBar({ headingId, heading, children }: { headingId: string; heading: string; children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-30 px-4" data-testid="pinned-key-bar">
      <div className="pointer-events-auto mx-auto max-w-[46rem] rounded-md border-2 border-border bg-surface px-3 py-2 shadow-lg">
        <div id={headingId} className="mb-1.5 font-display text-[13px] font-semibold">{heading}</div>
        <div className="flex flex-wrap items-center gap-2">{children}</div>
      </div>
    </div>
  );
}

// When this device does not hold the member's key, the password or organizer key is asked for again to
// open the stored copy.
export function GroupKeySync({ initiativeId, onOpenSettings }: { initiativeId: string; onOpenSettings?: () => void }) {
  const { t, i18n } = useTranslation();
  const { authFetch, session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const role = session?.role === 'organizer' ? 'organizer' : session?.role === 'participant' ? 'participant' : null;
  const [view, setView] = useState<View>('quiet');
  const [holds, setHolds] = useState(false);
  const [catchingUp, setCatchingUp] = useState(false);
  const [words, setWords] = useState('');
  const [secretInput, setSecretInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  const [nobodyHolds, setNobodyHolds] = useState(false);
  const [freshWords, setFreshWords] = useState<number[] | null>(null);
  const [expectedAt, setExpectedAt] = useState<number | null>(null);
  const [arrived, setArrived] = useState(false);
  const viewRef = useRef<View>('quiet');
  const waitingSince = useRef<number | null>(null);
  useEffect(() => {
    viewRef.current = view;
    waitingSince.current = view === 'waiting' ? (waitingSince.current ?? Date.now()) : null;
  }, [view]);

  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    let tries = 0;
    const attempt = async () => {
      if (cancelled) return;
      const privateKey = heldPrivateKey(initiativeId, subjectId);
      const publicKey = heldPublicKey(initiativeId, subjectId);
      if (!privateKey || !publicKey) {
        tries += 1;
        if (tries < KEY_WAIT_TRIES) {
          setTimeout(() => void attempt(), KEY_WAIT_MS);
          return;
        }
        try {
          if (role && (await accountHasKey(authFetch, initiativeId, role)) && !cancelled) setView('password');
        } catch {
        }
        return;
      }
      try {
        const loaded = await loadGroupKeys(authFetch, { initiativeId, subjectId, privateKey, publicKey });
        if (cancelled) return;
        if (!loaded.groupHasKey) {
          await makeFirstGroupKey(authFetch, { initiativeId, subjectId, privateKey, publicKey }, groupCreatedSealedHere(initiativeId));
          if (!cancelled) setRound((r) => r + 1);
          return;
        }
        if (loaded.held.length > 0) {
          if (viewRef.current === 'waiting') setArrived(true);
          setView('quiet');
          setHolds(true);
          if (loaded.missing.length === 0) {
            setCatchingUp(false);
            if (loaded.askInAdvance) await askForNextInAdvance(authFetch, { initiativeId, subjectId, privateKey, publicKey }).catch(() => false);
            if (loaded.renewDue && loaded.holdsLatest) {
              const made = await renewGroupKey(authFetch, { initiativeId, subjectId, privateKey, publicKey });
              if (!cancelled && made !== 'not_due') setRound((r) => r + 1);
            }
            return;
          }
          setCatchingUp(true);
          if (loaded.request !== 'waiting' && loaded.request !== 'refused') {
            await askWithHeldWords(authFetch, { initiativeId, subjectId, privateKey, publicKey });
          }
          return;
        }
        setHolds(false);
        setNobodyHolds(loaded.nobodyHolds);
        if (loaded.canRestart) {
          setView('restart');
          return;
        }
        const carried = peekPendingInviteWords(initiativeId);
        if (carried && loaded.request !== 'waiting') {
          await askWithWords(authFetch, { initiativeId, privateKey, publicKey, secret: carried });
          dropPendingInviteWords(initiativeId);
          if (!cancelled) {
            setView('waiting');
            setRound((r) => r + 1);
          }
          return;
        }
        if (carried) dropPendingInviteWords(initiativeId);
        setExpectedAt(loaded.request === 'waiting' ? expectedArrival(loaded.visibleInMs, Date.now()) : null);
        setView(loaded.request === 'waiting' ? 'waiting' : loaded.request === 'refused' ? 'refused' : 'words');
      } catch (err) {
        if (err instanceof SecondHalfMissingError && !cancelled) {
          await dropKeyWithoutSecondHalf(privateKey);
          if (!cancelled) setView('password');
          return;
        }
      }
    };
    void attempt();
    return () => {
      cancelled = true;
    };
  }, [authFetch, initiativeId, subjectId, role, round]);

  useEffect(() => {
    if (!holds || !subjectId) return;
    let stopped = false;
    let cancel: (() => void) | undefined;
    const run = async () => {
      try {
        await handOverWaiting(authFetch, initiativeId, subjectId);
      } catch {
      }
      if (!stopped) cancel = setVisibleTimeout(() => void run(), nextHandOverDelay(nextHandOverMark(), Date.now(), Math.random()));
    };
    void run();
    return () => {
      stopped = true;
      cancel?.();
    };
  }, [holds, authFetch, initiativeId, subjectId]);

  useEffect(() => {
    if (arrived) notifyKeyArrived(t('inviteWords.arrivedHeading'), t('inviteWords.arrivedBody'));
  }, [arrived, t]);

  useEffect(() => onLookForKeys(() => setRound((r) => r + 1)), []);
  useEffect(() => {
    if (view === 'waiting') {
      return setVisibleTimeout(() => setRound((r) => r + 1), waitingCheckDelay(Date.now() - (waitingSince.current ?? Date.now())));
    }
    const often = view === 'refused' || catchingUp;
    if (!often && !holds) return;
    return setVisibleInterval(() => setRound((r) => r + 1), often ? WAITING_CHECK_EVERY_MS : UP_TO_DATE_CHECK_EVERY_MS);
  }, [view, catchingUp, holds, round]);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const scrolledPast = useScrolledPast(cardRef, `${view}:${freshWords ? 'fresh' : ''}`);

  if (freshWords) {
    return (
      <Card className="mb-4">
        <div className="font-display text-[15px] font-semibold mb-2">{t('inviteWords.restartedHeading')}</div>
        <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('inviteWords.restartedBody')}</p>
        <p className="mb-3 font-mono text-[15px] leading-relaxed break-words">{inviteWords(freshWords, i18n.language.startsWith('es') ? 'es' : 'en').join(' ')}</p>
        <Button onClick={() => setFreshWords(null)}>{t('inviteWords.restartedDone')}</Button>
      </Card>
    );
  }

  if (view === 'quiet') {
    if (!arrived) return null;
    return (
      <Card className="mb-4" role="status" data-testid="key-arrived-card">
        <div className="font-display text-[15px] font-semibold mb-2">{t('inviteWords.arrivedHeading')}</div>
        <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('inviteWords.arrivedBody')}</p>
        <Button onClick={() => setArrived(false)}>{t('inviteWords.restartedDone')}</Button>
      </Card>
    );
  }

  if (view === 'restart') {
    const restart = async () => {
      if (!subjectId) return;
      const privateKey = heldPrivateKey(initiativeId, subjectId);
      const publicKey = heldPublicKey(initiativeId, subjectId);
      if (!privateKey || !publicKey) return;
      setError('');
      setBusy(true);
      try {
        const secret = await startFreshGroupKey(authFetch, { initiativeId, subjectId, privateKey, publicKey });
        if (secret) setFreshWords(secret);
        setView('quiet');
        setRound((r) => r + 1);
      } catch (err) {
        setError(describeError(t, err, 'participantLogin.errorGeneric'));
      } finally {
        setBusy(false);
      }
    };
    return (
      <>
        <div ref={cardRef}>
          <Card className="mb-4">
            <div className="font-display text-[15px] font-semibold mb-2">{t('inviteWords.restartHeading')}</div>
            <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('inviteWords.restartBody')}</p>
            {error && <p role="alert" className="mb-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
            <Button onClick={() => void restart()} disabled={busy}>
              {t('inviteWords.restartCta')}
            </Button>
          </Card>
        </div>
        {scrolledPast && (
          <PinnedBar headingId="restart-key-pinned-heading" heading={t('inviteWords.restartHeading')}>
            <Button onClick={() => void restart()} disabled={busy}>
              {t('inviteWords.restartCta')}
            </Button>
          </PinnedBar>
        )}
      </>
    );
  }

  if (view === 'waiting') {
    const meanwhile: Array<{ key: string; mark: 'book' | 'shield' | 'gear'; label: string; to?: string; open?: () => void }> = [
      { key: 'tour', mark: 'book', label: t('inviteWords.meanwhileTour'), to: '/tutorial' },
      { key: 'privacy', mark: 'shield', label: t('inviteWords.meanwhilePrivacy'), to: '/privacy' },
      ...(onOpenSettings ? [{ key: 'settings', mark: 'gear' as const, label: t('inviteWords.meanwhileSettings'), open: onOpenSettings }] : []),
    ];
    return (
      <Card className="mb-4" data-testid="key-waiting-card">
        <div className="font-display text-[15px] font-semibold mb-2">{t('inviteWords.waitingHeading')}</div>
        <p className="text-[13px] leading-relaxed text-muted">{t('inviteWords.waitingBody')}</p>
        {nobodyHolds ? (
          <p className="mt-2 text-[13px] leading-relaxed">{t('inviteWords.nobodyHolds')}</p>
        ) : (
          <p className="mt-2 text-[13px] font-semibold leading-relaxed" data-testid="key-expected">
            {expectedAt !== null
              ? t('inviteWords.waitingEta', { time: formatTime(expectedAt, { hour: 'numeric', minute: '2-digit' }) })
              : t('inviteWords.waitingLate')}
          </p>
        )}
        <div className="mt-4 border-t border-border/30 pt-3">
          <div className="mb-2 font-body text-xs uppercase tracking-[0.4px] text-muted">{t('inviteWords.meanwhileHeading')}</div>
          <ul className="flex flex-col gap-2">
            {meanwhile.map((m) => (
              <li key={m.key} className="flex items-center gap-2.5 text-[13px] leading-relaxed">
                <span aria-hidden="true" className="shrink-0">
                  <NoteMark name={m.mark} size={20} fill="var(--mark-neutral)" />
                </span>
                {m.to ? (
                  <Link to={m.to} className="text-teal underline underline-offset-2">{m.label}</Link>
                ) : (
                  <button type="button" onClick={m.open} className="text-left text-teal underline underline-offset-2">{m.label}</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      </Card>
    );
  }

  if (view === 'password') {
    const reopen = async () => {
      if (!subjectId || !role) return;
      setError('');
      setBusy(true);
      try {
        await reopenMemberKey(authFetch, { initiativeId, subjectId, role, secret: reopenSecretFrom(role, secretInput) });
        setSecretInput('');
        setView('quiet');
        setRound((r) => r + 1);
      } catch (err) {
        setError(
          err instanceof ApiError && (err.code === 'password_incorrect' || err.code === 'organizer_key_incorrect')
            ? role === 'organizer' ? t('organizerRecoveryCode.regenerateErrorKey') : t('recoveryCode.regenerateErrorPassword')
            : describeError(t, err, 'participantLogin.errorGeneric'),
        );
      } finally {
        setBusy(false);
      }
    };
    return (
      <>
      <div ref={cardRef}>
      <Card className="mb-4">
        <div className="font-display text-[15px] font-semibold mb-2">{t('inviteWords.passwordHeading')}</div>
        <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('inviteWords.passwordBody')}</p>
        <label htmlFor="reopen-key-secret" className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block">
          {role === 'organizer' ? t('organizerNotify.keyLabel') : t('recoveryCode.regeneratePasswordLabel')}
        </label>
        <TextInput id="reopen-key-secret" type="password" autoComplete="current-password" value={secretInput} onChange={(e) => setSecretInput(e.target.value)} />
        {error && <p role="alert" className="mt-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
        <div className="mt-3">
          <Button onClick={() => void reopen()} disabled={busy || !role || !reopenSecretFrom(role, secretInput)}>
            {t('inviteWords.cta')}
          </Button>
        </div>
      </Card>
      </div>
      {scrolledPast && (
        <PinnedBar headingId="reopen-key-pinned-heading" heading={t('inviteWords.passwordHeading')}>
          <TextInput
            aria-labelledby="reopen-key-pinned-heading"
            type="password"
            autoComplete="current-password"
            className="min-w-0 flex-1"
            value={secretInput}
            onChange={(e) => setSecretInput(e.target.value)}
          />
          <Button onClick={() => void reopen()} disabled={busy || !role || !reopenSecretFrom(role, secretInput)}>
            {t('inviteWords.cta')}
          </Button>
        </PinnedBar>
      )}
      </>
    );
  }

  // Typed words become the five positions here. What is sent is the proof made from them and the words
  // sealed to the member's own key.
  async function submit() {
    setError('');
    const secret = parseInviteWords(words);
    if (!secret || !subjectId) {
      setError(t('inviteWords.refused'));
      return;
    }
    const privateKey = heldPrivateKey(initiativeId, subjectId);
    const publicKey = heldPublicKey(initiativeId, subjectId);
    if (!privateKey || !publicKey) return;
    setBusy(true);
    try {
      await askWithWords(authFetch, { initiativeId, privateKey, publicKey, secret });
      afterReset(initiativeId, true);
      setWords('');
      setView('waiting');
      setRound((r) => r + 1);
    } catch (err) {
      setError(describeError(t, err, 'participantLogin.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <div ref={cardRef}>
    <Card className="mb-4" data-testid="invite-words-card">
      <div className="font-display text-[15px] font-semibold mb-2">{t('inviteWords.heading')}</div>
      {view === 'refused' && <p role="alert" className="mb-2 text-[13px] leading-relaxed text-danger-fg">{t('inviteWords.refused')}</p>}
      {afterReset(initiativeId) && <p className="mb-2 text-[13px] leading-relaxed">{t('inviteWords.afterReset')}</p>}
      <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('inviteWords.body')}</p>
      {nobodyHolds && <p className="mb-3 text-[13px] leading-relaxed">{t('inviteWords.nobodyHolds')}</p>}
      <label htmlFor="invite-words" className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block">
        {t('inviteWords.label')}
      </label>
      <p id="invite-words-hint" className="mb-2 text-[12px] leading-relaxed text-muted">{t('inviteWords.typeHint')}</p>
      <TextInput id="invite-words" aria-describedby="invite-words-hint" autoComplete="off" spellCheck={false} value={words} onChange={(e) => setWords(e.target.value)} />
      {error && <p role="alert" className="mt-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
      <div className="mt-3">
        <Button onClick={() => void submit()} disabled={busy || !words.trim()}>
          {t('inviteWords.cta')}
        </Button>
      </div>
    </Card>
    </div>
    {scrolledPast && (
      <PinnedBar headingId="invite-words-pinned-heading" heading={t('inviteWords.heading')}>
        <TextInput
          aria-labelledby="invite-words-pinned-heading"
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1"
          value={words}
          onChange={(e) => setWords(e.target.value)}
        />
        <Button onClick={() => void submit()} disabled={busy || !words.trim()}>
          {t('inviteWords.cta')}
        </Button>
      </PinnedBar>
    )}
    </>
  );
}
