// The Verified chat key at the top of that chat. The organizing team's apps handle it with nothing shown.
// A member verified in person compares words with someone on the team before a copy is kept.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { describeError } from '../../api/client';
import { getMemberPublicKey } from '../../api/knownKeys';
import { getVerifiedKeys } from '../../api/verifiedKeys';
import { heldGroupKeys, subscribeGroupKeys } from '../../crypto/groupKeyStore';
import type { InviteLanguage } from '../../crypto/inviteWords';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import { subscribeRoomKeys } from '../../crypto/roomKeyStore';
import { checkWordsFor, roomKeyWords } from '../../crypto/roomKeys';
import {
  answerVerifiedKeyRequests,
  askAsTeam,
  askForNewerVerifiedKeys,
  askNextVerifiedKeyInAdvance,
  heldVerifiedKeys,
  holdsNewestLive,
  keepCopies,
  keepLeadCopies,
  keepRenewedCopies,
  leaveForMember,
  loadVerifiedKeys,
  makeFirstVerifiedKey,
  memberCandidates,
  renewVerifiedKey,
  startFreshVerifiedKey,
  subscribeVerifiedKeys,
  type OwnKeys,
} from '../../crypto/verifiedKeyStore';
import { LanguageChoice, WordList } from './RoomKeyPanel';
import { useCompareWordsInfo } from './CompareWordsInfo';

import { setVisibleInterval, setVisibleTimeout } from '../../lib/visibleTimers';
import { onLookForKeys } from './lookForKeys';

const RECEIVE_CHECK_EVERY_MS = 4_000;
const RECEIVE_FAST_FOR_MS = 10 * 60_000;
const RECEIVE_SLOW_EVERY_MS = 30_000;
const RENEWAL_CHECK_EVERY_MS = 60_000;

type Receiving =
  | { step: 'words' }
  | { step: 'check'; keys: ReadonlyMap<number, CryptoKey>; sealed: string[] }
  | { step: 'notKept' };

function useOwnKeys(initiativeId: string): { subjectId: string | null; keysNow: () => OwnKeys | null } {
  const { session } = useAuth();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const keysNow = (): OwnKeys | null => {
    if (!subjectId) return null;
    const privateKey = heldPrivateKey(initiativeId, subjectId);
    const publicKey = heldPublicKey(initiativeId, subjectId);
    return privateKey && publicKey ? { initiativeId, subjectId, privateKey, publicKey } : null;
  };
  return { subjectId, keysNow };
}

export type VerifiedKeyFocus = { nonce: number };

// For a verified member, a copy received is kept only after the three words match. Holding the key, their
// app asks for newer keys and keeps those tagged under one it holds.
export function VerifiedKeyPanel({
  initiativeId,
  myHandle,
  focus = null,
}: {
  initiativeId: string;
  myHandle: string | null;
  focus?: VerifiedKeyFocus | null;
}) {
  const { t, i18n } = useTranslation();
  const { authFetch } = useAuth();
  const { subjectId, keysNow } = useOwnKeys(initiativeId);
  const [status, setStatus] = useState<'quiet' | 'lead' | 'holder' | 'locked'>('quiet');
  const [round, setRound] = useState(0);
  const [language, setLanguage] = useState<InviteLanguage>(i18n.language.startsWith('es') ? 'es' : 'en');
  const [receiving, setReceiving] = useState<Receiving | null>(null);
  const [words, setWords] = useState<string[] | null>(null);
  const [kept, setKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => subscribeGroupKeys(() => setRound((r) => r + 1)), []);
  useEffect(() => onLookForKeys(() => setRound((r) => r + 1)), []);
  useEffect(() => subscribeRoomKeys(() => setRound((r) => r + 1)), []);

  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    void (async () => {
      const params = keysNow();
      if (!params || !heldGroupKeys(initiativeId, subjectId)?.size) return;
      try {
        const loaded = await loadVerifiedKeys(authFetch, params);
        if (cancelled) return;
        if (loaded.state.lead) {
          setStatus('lead');
          if (loaded.state.canStart) {
            if (await makeFirstVerifiedKey(authFetch, params)) setRound((r) => r + 1);
            return;
          }
          if ((await keepLeadCopies(authFetch, params, loaded.state.handOvers)) > 0
            || (loaded.held.length === 0 && (await startFreshVerifiedKey(authFetch, params, loaded)))
            || (await renewVerifiedKey(authFetch, params, loaded))) {
            if (!cancelled) setRound((r) => r + 1);
            return;
          }
          if (holdsNewestLive(loaded)) await answerVerifiedKeyRequests(authFetch, params);
          else await askAsTeam(authFetch, params, loaded);
          await askNextVerifiedKeyInAdvance(authFetch, params, loaded).catch(() => false);
          return;
        }
        const live = loaded.state.liveEpochs;
        if (loaded.held.length === 0 || (live.length > 0 && !loaded.held.some((e) => live.includes(e)))) {
          setStatus('locked');
          return;
        }
        setStatus('holder');
        if ((await keepRenewedCopies(authFetch, params, loaded.state.handOvers)) > 0) {
          if (!cancelled) setRound((r) => r + 1);
          return;
        }
        await askForNewerVerifiedKeys(authFetch, params, loaded);
        await askNextVerifiedKeyInAdvance(authFetch, params, loaded).catch(() => false);
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authFetch, initiativeId, subjectId, round]);

  useEffect(() => {
    if (status !== 'lead' && status !== 'holder') return;
    return setVisibleInterval(() => setRound((r) => r + 1), RENEWAL_CHECK_EVERY_MS);
  }, [status]);

  useEffect(() => {
    let cancelled = false;
    const set = (w: string[] | null) => {
      if (!cancelled) setWords(w);
    };
    const own = keysNow();
    if (receiving?.step === 'words' && own) void roomKeyWords(own.publicKey, initiativeId, language).then(set);
    else if (receiving?.step === 'check' && own) void checkWordsFor(receiving.keys, own.publicKey, initiativeId, language, 'verified').then(set);
    else set(null);
    return () => {
      cancelled = true;
    };
  }, [receiving, language, initiativeId]);

  useEffect(() => {
    if (receiving?.step !== 'words') return;
    let cancelled = false;
    const look = async () => {
      const params = keysNow();
      if (!params) return;
      try {
        const state = await getVerifiedKeys(authFetch, initiativeId);
        const fresh = state.handOvers.filter((h) => !refused.has(h.sealedKey));
        const keys = await memberCandidates(fresh, params);
        if (!cancelled && keys.size > 0) setReceiving({ step: 'check', keys, sealed: fresh.filter((h) => keys.has(h.epoch)).map((h) => h.sealedKey) });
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

  const actedOn = useRef(0);
  useEffect(() => {
    if (!focus || focus.nonce === actedOn.current || status !== 'locked') return;
    actedOn.current = focus.nonce;
    setReceiving((r) => r ?? { step: 'words' });
  }, [focus, status]);

  const info = useCompareWordsInfo('handOver');
  if (status === 'quiet' || status === 'lead') return null;
  if (status === 'holder') return kept ? <p role="status" className="mb-4 text-[13px] leading-relaxed">{t('verifiedKeyCheck.kept')}</p> : null;

  const wordsLabel = t('roomKeyCheck.wordsLabel');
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
        {t('verifiedKeyCheck.lockedHeading')}
        {(receiving?.step === 'words' || receiving?.step === 'check') && info.trigger}
      </div>
      {(receiving?.step === 'words' || receiving?.step === 'check') && info.panel}
      {!receiving && (
        <>
          <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('verifiedKeyCheck.lockedBody')}</p>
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

type Giving =
  | { step: 'words'; publicKey: string }
  | { step: 'check'; publicKey: string; keys: ReadonlyMap<number, CryptoKey> }
  | { step: 'notGiven' };

// The giver's side at the verification meeting: a copy of every epoch is left for the member only after
// the eight words match, then the three words show what was handed over.
export function VerifiedKeyHandOver({ initiativeId, handle }: { initiativeId: string; handle: string }) {
  const { t, i18n } = useTranslation();
  const { authFetch } = useAuth();
  const { subjectId, keysNow } = useOwnKeys(initiativeId);
  const [holds, setHolds] = useState(false);
  const [giving, setGiving] = useState<Giving | null>(null);
  const [language, setLanguage] = useState<InviteLanguage>(i18n.language.startsWith('es') ? 'es' : 'en');
  const [words, setWords] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const look = () => setHolds(Boolean(subjectId && heldVerifiedKeys(initiativeId, subjectId)?.size));
    look();
    return subscribeVerifiedKeys(look);
  }, [initiativeId, subjectId]);

  useEffect(() => {
    let cancelled = false;
    const set = (w: string[] | null) => {
      if (!cancelled) setWords(w);
    };
    if (giving?.step === 'words') void roomKeyWords(giving.publicKey, initiativeId, language).then(set);
    else if (giving?.step === 'check') void checkWordsFor(giving.keys, giving.publicKey, initiativeId, language, 'verified').then(set);
    else set(null);
    return () => {
      cancelled = true;
    };
  }, [giving, language, initiativeId]);

  const info = useCompareWordsInfo('handOver');
  if (!holds) return null;
  const wordsLabel = t('roomKeyCheck.wordsLabel');
  const start = async () => {
    setError('');
    setBusy(true);
    try {
      setGiving({ step: 'words', publicKey: (await getMemberPublicKey(authFetch, initiativeId, handle)).publicKey });
    } catch (err) {
      setError(describeError(t, err, 'participantLogin.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };
  const give = async (publicKey: string) => {
    const params = keysNow();
    if (!params) return;
    setError('');
    setBusy(true);
    try {
      setGiving({ step: 'check', publicKey, keys: await leaveForMember(authFetch, params, handle, publicKey) });
    } catch (err) {
      setError(describeError(t, err, 'participantLogin.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setGiving(null);
    setError('');
  };
  if (!giving) {
    return (
      <div className="mt-2" data-testid="verified-key-hand-over">
        <Button variant="secondary" onClick={() => void start()} disabled={busy}>{t('verifiedKeyCheck.giveCta')}</Button>
        <p className="text-muted text-[11px] mt-1">{t('verifiedKeyCheck.giveBody')}</p>
        {error && <p role="alert" className="mt-1 text-xs text-danger-fg">{error}</p>}
      </div>
    );
  }
  return (
    <Card className="mt-2" data-testid="verified-key-hand-over">
      <div className="font-display text-[15px] font-semibold mb-2">
        {t('verifiedKeyCheck.giveCta')}
        {(giving.step === 'words' || giving.step === 'check') && info.trigger}
      </div>
      {(giving.step === 'words' || giving.step === 'check') && info.panel}
      {giving.step === 'words' && (
        <>
          <p className="text-[13px] leading-relaxed">{t('roomKeyCheck.giveWords')}</p>
          <WordList words={words} label={wordsLabel} />
          <LanguageChoice language={language} onChange={setLanguage} />
          {error && <p role="alert" className="mt-2 text-[12px] leading-relaxed text-danger-fg">{error}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => void give(giving.publicKey)} disabled={busy || !words}>{t('roomKeyCheck.giveMatch')}</Button>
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
          <p role="alert" className="mb-3 text-[13px] leading-relaxed">{t('verifiedKeyCheck.notGiven')}</p>
          <Button onClick={close}>{t('roomKeyCheck.giveDone')}</Button>
        </>
      )}
    </Card>
  );
}
