// The room key panel at the top of the organizers' room: the hand-over by comparing eight words and then
// three, in person or on a call, and the upkeep done with nothing shown while the room is open.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, TextInput } from '../../components/ui';
import { Mark } from '../../components/marks';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { ApiError, describeError } from '../../api/client';
import { getRoomKeys } from '../../api/roomKeys';
import { heldGroupKeys, subscribeGroupKeys } from '../../crypto/groupKeyStore';
import type { InviteLanguage } from '../../crypto/inviteWords';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import {
  answerRoomKeyRequests,
  askForNewerRoomKeys,
  askNextRoomKeyInAdvance,
  candidateCopies,
  findReceiver,
  holdsNewestLive,
  keepCopies,
  keepRenewedCopies,
  leaveCopies,
  loadRoomKeys,
  makeFirstRoomKey,
  renewRoomKey,
  startFreshRoomKey,
  type LeadKeys,
  type LoadedRoomKeys,
} from '../../crypto/roomKeyStore';
import { checkWordsFor, roomKeyWords } from '../../crypto/roomKeys';
import { useCompareWordsInfo } from './CompareWordsInfo';

import { setVisibleInterval, setVisibleTimeout } from '../../lib/visibleTimers';
import { onLookForKeys } from './lookForKeys';

const RECEIVE_CHECK_EVERY_MS = 4_000;
const RECEIVE_FAST_FOR_MS = 10 * 60_000;
const RECEIVE_SLOW_EVERY_MS = 30_000;
const RENEWAL_CHECK_EVERY_MS = 60_000;

type Giving =
  | { step: 'handle' }
  | { step: 'words'; handle: string; publicKey: string }
  | { step: 'check'; publicKey: string; keys: ReadonlyMap<number, CryptoKey> }
  | { step: 'notGiven' };

type Receiving =
  | { step: 'words' }
  | { step: 'check'; keys: ReadonlyMap<number, CryptoKey>; sealed: string[] }
  | { step: 'notKept' };

export const WORD_EM = 0.62;
export const NUMBER_EM = 2;
export function wordColumns(words: readonly string[]): string {
  const widest = Math.max(0, ...words.map((w) => [...w].length));
  const min = Math.round((widest * WORD_EM + NUMBER_EM) * 100) / 100;
  return `repeat(auto-fill, minmax(min(100%, ${min}em), 1fr))`;
}

export function KeyLink({ children, onClick, expanded }: { children: ReactNode; onClick: () => void; expanded?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      {...(expanded !== undefined ? { 'aria-expanded': expanded } : {})}
      className="mark-lift inline-flex items-center gap-1.5 border-0 bg-transparent p-0 text-[13px] font-semibold text-teal cursor-pointer hover:underline"
    >
      <Mark name="keyQuatrefoil" className="h-[18px] w-auto shrink-0" fill="var(--color-plum)" />
      {children}
    </button>
  );
}

export const KEPT_SHOWN_MS = 10_000;

export function WordList({ words, label }: { words: string[] | null; label: string }) {
  if (!words) return null;
  return (
    <ol aria-label={label} className="my-3 grid gap-x-6 gap-y-1 font-mono text-[15px]" style={{ gridTemplateColumns: wordColumns(words) }}>
      {words.map((word, i) => (
        <li key={i} className="min-w-0 [overflow-wrap:anywhere]">
          <span className="mr-1 text-muted text-[12px]">{i + 1}.</span>
          {word}
        </li>
      ))}
    </ol>
  );
}

export function LanguageChoice({ language, onChange }: { language: InviteLanguage; onChange: (l: InviteLanguage) => void }) {
  const { t } = useTranslation();
  return (
    <div className="mb-1">
      <div role="group" aria-label={t('roomKeyCheck.languageLabel')} className="flex items-center gap-2 text-[12px]">
        <span className="text-muted">{t('roomKeyCheck.languageLabel')}</span>
        {(['en', 'es'] as const).map((l) => (
          <Button key={l} variant={language === l ? 'secondary' : 'ghost'} aria-pressed={language === l} onClick={() => onChange(l)} className="px-2 py-0.5 text-[12px]">
            {t(l === 'es' ? 'nav.languageSpanish' : 'nav.languageEnglish')}
          </Button>
        ))}
      </div>
      <p className="mt-1 text-[12px] leading-relaxed text-muted">{t('roomKeyCheck.languageHint')}</p>
    </div>
  );
}

export type RoomKeyFocus = { kind: 'compare'; nonce: number } | { kind: 'give'; handle: string; nonce: number };

// A copy is left for someone only after the person confirms the eight words match, and a copy received is
// kept only after the three words match. Copies said not to match are not offered again while the panel
// is open.
export function RoomKeyPanel({ initiativeId, myHandle, focus }: { initiativeId: string; myHandle: string | null; focus?: RoomKeyFocus | null }) {
  const { t, i18n } = useTranslation();
  const { authFetch, session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const [status, setStatus] = useState<'quiet' | 'holder' | 'locked' | 'restart'>('quiet');
  const [loaded, setLoaded] = useState<LoadedRoomKeys | null>(null);
  const [round, setRound] = useState(0);
  const [language, setLanguage] = useState<InviteLanguage>(i18n.language.startsWith('es') ? 'es' : 'en');
  const [giving, setGiving] = useState<Giving | null>(null);
  const [receiving, setReceiving] = useState<Receiving | null>(null);
  const [handle, setHandle] = useState('');
  const [words, setWords] = useState<string[] | null>(null);
  const [kept, setKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());

  const keysNow = (): LeadKeys | null => {
    if (!subjectId) return null;
    const privateKey = heldPrivateKey(initiativeId, subjectId);
    const publicKey = heldPublicKey(initiativeId, subjectId);
    return privateKey && publicKey ? { initiativeId, subjectId, privateKey, publicKey } : null;
  };

  useEffect(() => subscribeGroupKeys(() => setRound((r) => r + 1)), []);
  useEffect(() => onLookForKeys(() => setRound((r) => r + 1)), []);

  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    void (async () => {
      const params = keysNow();
      if (!params || !heldGroupKeys(initiativeId, subjectId)?.size) return;
      try {
        const loaded = await loadRoomKeys(authFetch, params);
        if (cancelled) return;
        if (loaded.state.canStart && loaded.held.length === 0) {
          await makeFirstRoomKey(authFetch, params);
          if (!cancelled) setRound((r) => r + 1);
          return;
        }
        setLoaded(loaded);
        if (loaded.held.length === 0) {
          setStatus(loaded.state.canRestart ? 'restart' : 'locked');
          return;
        }
        setStatus('holder');
        if ((await renewRoomKey(authFetch, params, loaded)) || (await keepRenewedCopies(authFetch, params, loaded.state.handOvers)) > 0) {
          if (!cancelled) setRound((r) => r + 1);
          return;
        }
        await askForNewerRoomKeys(authFetch, params, loaded);
        await askNextRoomKeyInAdvance(authFetch, params, loaded).catch(() => false);
        if (holdsNewestLive(loaded)) await answerRoomKeyRequests(authFetch, params);
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authFetch, initiativeId, subjectId, round]);

  const actedOn = useRef(0);
  useEffect(() => {
    if (!focus || focus.nonce === actedOn.current) return;
    if (focus.kind === 'compare' && status === 'locked') {
      actedOn.current = focus.nonce;
      setReceiving((r) => r ?? { step: 'words' });
    } else if (focus.kind === 'give' && status === 'holder') {
      actedOn.current = focus.nonce;
      setHandle(focus.handle);
      setError('');
      void findReceiver(authFetch, initiativeId, focus.handle).then(
        (publicKey) => setGiving({ step: 'words', handle: focus.handle, publicKey }),
        () => setGiving({ step: 'handle' }),
      );
    }
  }, [focus, status, authFetch, initiativeId]);

  useEffect(() => {
    if (status !== 'holder') return;
    return setVisibleInterval(() => setRound((r) => r + 1), RENEWAL_CHECK_EVERY_MS);
  }, [status]);

  useEffect(() => {
    let cancelled = false;
    const set = (w: string[] | null) => {
      if (!cancelled) setWords(w);
    };
    const own = keysNow();
    if (giving?.step === 'words') void roomKeyWords(giving.publicKey, initiativeId, language).then(set);
    else if (giving?.step === 'check') void checkWordsFor(giving.keys, giving.publicKey, initiativeId, language).then(set);
    else if (receiving?.step === 'words' && own) void roomKeyWords(own.publicKey, initiativeId, language).then(set);
    else if (receiving?.step === 'check' && own) void checkWordsFor(receiving.keys, own.publicKey, initiativeId, language).then(set);
    else set(null);
    return () => {
      cancelled = true;
    };
  }, [giving, receiving, language, initiativeId]);

  useEffect(() => {
    if (receiving?.step !== 'words') return;
    let cancelled = false;
    const look = async () => {
      const params = keysNow();
      if (!params) return;
      try {
        const state = await getRoomKeys(authFetch, initiativeId);
        const fresh = state.handOvers.filter((h) => !refused.has(h.sealedKey));
        const keys = await candidateCopies(fresh, params);
        if (!cancelled && keys.size > 0) {
          setReceiving({ step: 'check', keys, sealed: fresh.filter((h) => keys.has(h.epoch)).map((h) => h.sealedKey) });
        }
      } catch {
      }
    };
    void look();
    const since = Date.now();
    let cancel: (() => void) | undefined;
    const next = () => {
      cancel = setVisibleTimeout(() => {
        if (cancelled) return;
        void look();
        next();
      }, Date.now() - since < RECEIVE_FAST_FOR_MS ? RECEIVE_CHECK_EVERY_MS : RECEIVE_SLOW_EVERY_MS);
    };
    next();
    return () => {
      cancelled = true;
      cancel?.();
    };
  }, [receiving, refused, authFetch, initiativeId]);

  const info = useCompareWordsInfo('handOver');
  useEffect(() => {
    if (!kept) return;
    const id = setTimeout(() => setKept(false), KEPT_SHOWN_MS);
    return () => clearTimeout(id);
  }, [kept]);

  if (status === 'quiet') return null;

  const wordsLabel = t('roomKeyCheck.wordsLabel');

  if (giving) {
    const params = keysNow();
    const find = async () => {
      setError('');
      const typed = handle.trim().replace(/^@/, '').toLowerCase();
      if (!typed) return;
      setBusy(true);
      try {
        setGiving({ step: 'words', handle: typed, publicKey: await findReceiver(authFetch, initiativeId, typed) });
      } catch (err) {
        setError(err instanceof ApiError && err.code === 'participant_not_found' ? t('roomKeyCheck.notFound') : describeError(t, err, 'participantLogin.errorGeneric'));
      } finally {
        setBusy(false);
      }
    };
    const give = async (to: { handle: string; publicKey: string }) => {
      if (!params) return;
      setError('');
      setBusy(true);
      try {
        const keys = await leaveCopies(authFetch, params, to.handle, to.publicKey);
        setGiving({ step: 'check', publicKey: to.publicKey, keys });
      } catch (err) {
        setError(describeError(t, err, 'participantLogin.errorGeneric'));
      } finally {
        setBusy(false);
      }
    };
    const close = () => {
      setGiving(null);
      setHandle('');
      setError('');
    };
    return (
      <Card className="mb-4">
        <div className="font-display text-[15px] font-semibold mb-2">
          {t('roomKeyCheck.giveCta')}
          {(giving.step === 'words' || giving.step === 'check') && info.trigger}
        </div>
        {(giving.step === 'words' || giving.step === 'check') && info.panel}
        {giving.step === 'handle' && (
          <>
            <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('roomKeyCheck.giveBody')}</p>
            <label htmlFor="room-key-handle" className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block">
              {t('roomKeyCheck.handleLabel')}
            </label>
            <TextInput id="room-key-handle" autoComplete="off" spellCheck={false} value={handle} onChange={(e) => setHandle(e.target.value)} />
            {error && <p role="alert" className="mt-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => void find()} disabled={busy || !handle.trim()}>{t('roomKeyCheck.findCta')}</Button>
              <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
            </div>
          </>
        )}
        {giving.step === 'words' && (
          <>
            <p className="text-[13px] leading-relaxed">{t('roomKeyCheck.giveWords')}</p>
            <WordList words={words} label={wordsLabel} />
            <LanguageChoice language={language} onChange={setLanguage} />
            {error && <p role="alert" className="mt-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={() => void give(giving)} disabled={busy || !words}>{t('roomKeyCheck.giveMatch')}</Button>
              <Button variant="secondary" onClick={() => setGiving({ step: 'notGiven' })} disabled={busy}>{t('roomKeyCheck.noMatch')}</Button>
            </div>
          </>
        )}
        {giving.step === 'check' && (
          <>
            <p className="text-[13px] leading-relaxed">{t('roomKeyCheck.giveCheck')}</p>
            <WordList words={words} label={wordsLabel} />
            <LanguageChoice language={language} onChange={setLanguage} />
            <div className="mt-3">
              <Button onClick={close}>{t('roomKeyCheck.giveDone')}</Button>
            </div>
          </>
        )}
        {giving.step === 'notGiven' && (
          <>
            <p role="alert" className="mb-3 text-[13px] leading-relaxed">{t('roomKeyCheck.notGiven')}</p>
            <Button onClick={close}>{t('roomKeyCheck.giveDone')}</Button>
          </>
        )}
      </Card>
    );
  }

  if (status === 'holder') {
    return (
      <div className="mb-4">
        {kept && <p role="status" className="mb-1 text-[13px] leading-relaxed">{t('roomKeyCheck.kept')}</p>}
        <KeyLink onClick={() => setGiving({ step: 'handle' })}>{t('roomKeyCheck.giveCta')}</KeyLink>
      </div>
    );
  }

  if (status === 'restart') {
    const restart = async () => {
      const params = keysNow();
      if (!params || !loaded) return;
      setError('');
      setBusy(true);
      try {
        await startFreshRoomKey(authFetch, params, loaded);
        setRound((r) => r + 1);
      } catch (err) {
        setError(describeError(t, err, 'participantLogin.errorGeneric'));
      } finally {
        setBusy(false);
      }
    };
    return (
      <Card className="mb-4">
        <div className="font-display text-[15px] font-semibold mb-2">{t('roomKeyCheck.restartHeading')}</div>
        <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('roomKeyCheck.restartBody')}</p>
        {error && <p role="alert" className="mb-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
        <Button onClick={() => void restart()} disabled={busy}>{t('roomKeyCheck.restartCta')}</Button>
      </Card>
    );
  }

  const keep = async (keys: ReadonlyMap<number, CryptoKey>) => {
    const params = keysNow();
    if (!params) return;
    setError('');
    setBusy(true);
    try {
      await keepCopies(authFetch, params, keys);
      setReceiving(null);
      setKept(true);
      setRound((r) => r + 1);
    } catch (err) {
      setError(describeError(t, err, 'participantLogin.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="mb-4">
      <div className="font-display text-[15px] font-semibold mb-2">
        {t('roomKeyCheck.lockedHeading')}
        {(receiving?.step === 'words' || receiving?.step === 'check') && info.trigger}
      </div>
      {(receiving?.step === 'words' || receiving?.step === 'check') && info.panel}
      {kept && <p className="text-[13px] leading-relaxed">{t('roomKeyCheck.kept')}</p>}
      {!receiving && !kept && (
        <>
          <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('roomKeyCheck.lockedBody')}</p>
          <Button onClick={() => setReceiving({ step: 'words' })}>{t('roomKeyCheck.compareCta')}</Button>
        </>
      )}
      {receiving?.step === 'words' && (
        <>
          {myHandle && <p className="mb-2 text-[13px] leading-relaxed">{t('roomKeyCheck.yourHandle', { handle: myHandle })}</p>}
          <p className="text-[13px] leading-relaxed">{t('roomKeyCheck.yourWords')}</p>
          <WordList words={words} label={wordsLabel} />
          <LanguageChoice language={language} onChange={setLanguage} />
          <p className="mt-2 text-[12px] leading-relaxed text-muted">{t('roomKeyCheck.waiting')}</p>
          <div className="mt-3">
            <Button variant="secondary" onClick={() => setReceiving(null)}>{t('common.cancel')}</Button>
          </div>
        </>
      )}
      {receiving?.step === 'check' && (
        <>
          <div className="font-display text-[14px] font-semibold mb-1">{t('roomKeyCheck.checkHeading')}</div>
          <p className="text-[13px] leading-relaxed">{t('roomKeyCheck.checkBody')}</p>
          <WordList words={words} label={wordsLabel} />
          <LanguageChoice language={language} onChange={setLanguage} />
          {error && <p role="alert" className="mt-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => void keep(receiving.keys)} disabled={busy || !words}>{t('roomKeyCheck.keep')}</Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setRefused((r) => new Set([...r, ...receiving.sealed]));
                setReceiving({ step: 'notKept' });
              }}
            >
              {t('roomKeyCheck.noMatch')}
            </Button>
          </div>
        </>
      )}
      {receiving?.step === 'notKept' && (
        <>
          <p role="alert" className="mb-3 text-[13px] leading-relaxed">{t('roomKeyCheck.notKept')}</p>
          <Button onClick={() => setReceiving({ step: 'words' })}>{t('roomKeyCheck.compareCta')}</Button>
        </>
      )}
    </Card>
  );
}
