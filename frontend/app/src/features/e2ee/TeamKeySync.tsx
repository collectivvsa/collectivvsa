// The team key kept current, and the team check: a member whose app takes no team key scans the flyer of,
// or compares words with, someone on the organizing team.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { getMembersKeepingWindow } from '../../api/participants';
import type { TeamSigner } from '../../api/teamKeys';
import { heldGroupKeys, subscribeGroupKeys } from '../../crypto/groupKeyStore';
import type { InviteLanguage } from '../../crypto/inviteWords';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import { shownName, useOpenedNames } from '../../crypto/openedNames';
import { subscribeRoomKeys } from '../../crypto/roomKeyStore';
import { roomKeyWords } from '../../crypto/roomKeys';
import { applyTeamConfirmations, checkSigner, checkSignerFromFlyer, ensureSigningKey, heldSigningKey, heldTeamKeys, keepTeamKeyCurrent, loadTeamKeys, subscribeTeamKeys, useTeamKeys, type OwnKeys } from '../../crypto/teamKeyStore';
import { reportTeamCanWrite } from '../../crypto/teamCanWrite';
import { subscribeKnownKeys } from '../../crypto/knownKeys';
import { dropPendingSigner, peekPendingSigner } from '../../crypto/pendingInviteWords';
import { TeamFlyerScanner } from './TeamFlyerScanner';
import { LanguageChoice, WordList } from './RoomKeyPanel';
import { useCompareWordsInfo } from './CompareWordsInfo';

import { setVisibleInterval } from '../../lib/visibleTimers';
import { onLookForKeys } from './lookForKeys';

const LOOK_EVERY_MS = 60_000;

function ownKeysNow(initiativeId: string, subjectId: string | null): OwnKeys | null {
  if (!subjectId) return null;
  const privateKey = heldPrivateKey(initiativeId, subjectId);
  const publicKey = heldPublicKey(initiativeId, subjectId);
  return privateKey && publicKey ? { initiativeId, subjectId, privateKey, publicKey } : null;
}

function useSubject(): string | null {
  const { session } = useAuth();
  return session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
}

function useLanguage(): [InviteLanguage, (l: InviteLanguage) => void] {
  const { i18n } = useTranslation();
  return useState<InviteLanguage>(i18n.language.startsWith('es') ? 'es' : 'en');
}

function useSignerWords(signPublicKey: string | null, initiativeId: string, language: InviteLanguage): string[] | null {
  const [words, setWords] = useState<string[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    setWords(null);
    if (signPublicKey) void roomKeyWords(signPublicKey, initiativeId, language).then((w) => !cancelled && setWords(w));
    return () => {
      cancelled = true;
    };
  }, [signPublicKey, language, initiativeId]);
  return words;
}

export function useTeamCheck(initiativeId: string) {
  const subjectId = useSubject();
  useTeamKeys();
  return subjectId ? (heldTeamKeys(initiativeId, subjectId)?.check ?? null) : null;
}

function useTeamNames(initiativeId: string): (handle: string) => string {
  const { authFetch } = useAuth();
  useOpenedNames();
  const queryClient = useQueryClient();
  const wall = useQuery({ queryKey: ['members', initiativeId], queryFn: () => getMembersKeepingWindow(queryClient, authFetch, initiativeId) });
  return (handle) => {
    const tile = wall.data?.members.find((m) => m.handle === handle);
    return shownName(tile?.name ?? null, tile?.username ?? null, handle) ?? handle;
  };
}

type Step = 'intro' | 'compare' | 'different';

// The check, in place of the composer: scan the flyer's QR code alone, or compare the eight words of a
// signing key with that person, in person or on a call.
export function TeamCheckCard({ initiativeId, onChecked }: { initiativeId: string; onChecked?: () => void }) {
  const { t } = useTranslation();
  const subjectId = useSubject();
  const check = useTeamCheck(initiativeId);
  const nameOf = useTeamNames(initiativeId);
  const [step, setStep] = useState<Step>('intro');
  const [chosen, setChosen] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [language, setLanguage] = useLanguage();
  const signers = check?.signers ?? [];
  const signer: TeamSigner | null = signers.find((s) => s.handle === chosen) ?? signers[0] ?? null;
  const words = useSignerWords(step === 'compare' && signer ? signer.signPublicKey : null, initiativeId, language);
  const info = useCompareWordsInfo('teamKey');
  if (!check || !subjectId) return null;

  const compareCta = (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setScanning(true)}>{t('teamKeyCheck.scanCta')}</Button>
        {signers.length > 0 && (
          <Button variant="secondary" onClick={() => setStep('compare')}>
            {t('teamKeyCheck.compareCta')}
          </Button>
        )}
      </div>
      {signers.length > 0 && <p className="text-muted text-[12px] leading-snug mt-2">{t('teamKeyCheck.compareWhere')}</p>}
      {scanning && (
        <TeamFlyerScanner
          initiativeId={initiativeId}
          subjectId={subjectId}
          onClose={() => setScanning(false)}
          onChecked={() => {
            setScanning(false);
            onChecked?.();
          }}
        />
      )}
    </div>
  );

  if (step === 'compare' && signer) {
    const name = nameOf(signer.handle);
    return (
      <Card data-testid="team-check">
        {signers.length > 1 && (
          <fieldset className="mb-3">
            <legend className="text-[13px] font-semibold mb-1">{t('teamKeyCheck.who')}</legend>
            <div className="flex flex-wrap gap-2">
              {signers.map((s) => (
                <Button key={s.handle} variant={s.handle === signer.handle ? 'secondary' : 'ghost'} aria-pressed={s.handle === signer.handle} onClick={() => setChosen(s.handle)}>
                  {nameOf(s.handle)}
                </Button>
              ))}
            </div>
          </fieldset>
        )}
        <div className="font-display text-[15px] font-semibold mb-2">
          {t('teamKeyCheck.compareHeading', { name })}
          {info.trigger}
        </div>
        {info.panel}
        <p className="text-[13px] leading-relaxed">{t('teamKeyCheck.compareBody', { name })}</p>
        <WordList words={words} label={t('roomKeyCheck.wordsLabel')} />
        <LanguageChoice language={language} onChange={setLanguage} />
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            disabled={!words}
            onClick={() => {
              void checkSigner({ initiativeId, subjectId }, signer).then(() => onChecked?.());
            }}
          >
            {t('teamKeyCheck.match')}
          </Button>
          <Button variant="secondary" onClick={() => setStep('different')}>
            {t('teamKeyCheck.different')}
          </Button>
        </div>
      </Card>
    );
  }

  if (step === 'different') {
    return (
      <Card data-testid="team-check">
        <p role="status" className="text-[13px] leading-relaxed">{t('teamKeyCheck.differentBody')}</p>
        {compareCta}
      </Card>
    );
  }

  return (
    <Card data-testid="team-check">
      {check.tookBefore ? (
        <p className="text-[13px] leading-relaxed">{t('teamKeyCheck.madeAgain')}</p>
      ) : (
        <>
          <div className="font-display text-[15px] font-semibold mb-2">{t('teamKeyCheck.needHeading')}</div>
          <p className="text-[13px] leading-relaxed">{t('teamKeyCheck.needBody')}</p>
        </>
      )}
      {compareCta}
    </Card>
  );
}

export function TeamCheckedNote() {
  const { t } = useTranslation();
  return (
    <div role="status" className="bg-success-bg border border-green/40 text-success-fg rounded-md px-4 py-3 text-sm">
      {t('teamKeyCheck.checked')}
    </div>
  );
}

// In Settings, for someone on the organizing team: the eight words of their own signing key, worked out
// from the key their app opened or made.
export function TeamCheckWordsSetting({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const subjectId = useSubject();
  useTeamKeys();
  const [language, setLanguage] = useLanguage();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    void (async () => {
      const params = ownKeysNow(initiativeId, subjectId);
      if (!params) {
        if (tries < 20) setTimeout(() => !cancelled && setTries((n) => n + 1), 500);
        return;
      }
      try {
        if (!heldTeamKeys(initiativeId, subjectId)) await loadTeamKeys(authFetch, params);
        if (!cancelled) await ensureSigningKey(authFetch, params);
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authFetch, initiativeId, subjectId, tries]);
  const signing = subjectId ? heldSigningKey(initiativeId, subjectId) : null;
  const words = useSignerWords(signing?.publicKey ?? null, initiativeId, language);
  if (!signing || !words) return null;
  return (
    <Card data-testid="team-check-words">
      <div className="font-display text-[15px] font-semibold mb-2">{t('teamKeyCheck.settingsHeading')}</div>
      <p className="text-[13px] leading-relaxed text-muted">{t('teamKeyCheck.settingsBody')}</p>
      <WordList words={words} label={t('teamKeyCheck.settingsHeading')} />
      <LanguageChoice language={language} onChange={setLanguage} />
    </Card>
  );
}

// Every minute while the page is shown, and when keys change: reads the team keys, applies the team's key
// confirmations, reports whether this app can write to the team, and on the team's side keeps the keys
// current.
export function TeamKeySync({ initiativeId }: { initiativeId: string }) {
  const { authFetch } = useAuth();
  const subjectId = useSubject();
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!subjectId || !peekPendingSigner(initiativeId)) return;
    let cancelled = false;
    let busy = false;
    const tryNow = () => {
      const fingerprint = peekPendingSigner(initiativeId);
      if (!fingerprint || busy || cancelled) return;
      busy = true;
      void checkSignerFromFlyer(authFetch, { initiativeId, subjectId }, fingerprint)
        .then((outcome) => {
          if (outcome !== 'later') dropPendingSigner(initiativeId);
        })
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    };
    tryNow();
    const off = subscribeKnownKeys(tryNow);
    return () => {
      cancelled = true;
      off();
    };
  }, [authFetch, initiativeId, subjectId, round]);

  useEffect(() => {
    if (!subjectId) return;
    return subscribeTeamKeys(() => {
      const params = ownKeysNow(initiativeId, subjectId);
      if (params) void reportTeamCanWrite(authFetch, params);
    });
  }, [authFetch, initiativeId, subjectId]);
  useEffect(() => subscribeGroupKeys(() => setRound((r) => r + 1)), []);
  useEffect(() => subscribeRoomKeys(() => setRound((r) => r + 1)), []);
  useEffect(() => setVisibleInterval(() => setRound((r) => r + 1), LOOK_EVERY_MS), []);
  useEffect(() => onLookForKeys(() => setRound((r) => r + 1)), []);

  useEffect(() => {
    if (!subjectId) return;
    let cancelled = false;
    void (async () => {
      const params = ownKeysNow(initiativeId, subjectId);
      if (!params || !heldGroupKeys(initiativeId, subjectId)?.size) return;
      try {
        const loaded = await loadTeamKeys(authFetch, params);
        if (!cancelled) await applyTeamConfirmations(params);
        if (!cancelled) await reportTeamCanWrite(authFetch, params);
        if (cancelled || !loaded.state.lead) return;
        await ensureSigningKey(authFetch, params);
        if (!cancelled && (await keepTeamKeyCurrent(authFetch, params))) await loadTeamKeys(authFetch, params);
      } catch {
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authFetch, initiativeId, subjectId, round]);

  return null;
}
