// Runs the re-sealing of a group's plain history in an organizer's or co-organizer's app, and shows its
// progress line. One run at a time per group in this tab.
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import type { Fetcher } from '../../api/client';
import { useAuth } from '../../auth/AuthContext';
import { heldGroupBegan, heldSession, subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { knownKeysMark, subscribeKnownKeys } from '../../crypto/knownKeys';
import { heldRoomKeys, subscribeRoomKeys } from '../../crypto/roomKeyStore';
import { sealingEpoch, subscribeTeamKeys } from '../../crypto/teamKeyStore';
import { heldVerifiedKeys, subscribeVerifiedKeys } from '../../crypto/verifiedKeyStore';
import { sealGroupHistory, type HistoryProgress } from './sealGroupHistory';

const RUNS_PER_KEYS = 3;
const RETRY_GAP_MS = 30_000;
interface Sealing {
  keys: string | null;
  runs: number;
  finished: boolean;
  notBefore: number;
  run: Promise<void> | null;
  progress: HistoryProgress | null;
  listeners: Set<() => void>;
}
const sealing = new Map<string, Sealing>();
const sealingOf = (initiativeId: string): Sealing => {
  let s = sealing.get(initiativeId);
  if (!s) sealing.set(initiativeId, (s = { keys: null, runs: 0, finished: false, notBefore: 0, run: null, progress: null, listeners: new Set() }));
  return s;
};

function heldKeysOf(initiativeId: string): string | null {
  const held = heldSession();
  if (!held || held.initiativeId !== initiativeId || held.keys.size === 0) return null;
  const newest = (keys: ReadonlyMap<number, CryptoKey> | null) => (keys && keys.size > 0 ? Math.max(...keys.keys()) : 0);
  return [
    held.subjectId,
    newest(held.keys),
    newest(heldRoomKeys(initiativeId, held.subjectId)),
    newest(heldVerifiedKeys(initiativeId, held.subjectId)),
    sealingEpoch(initiativeId, held.subjectId)?.epoch ?? 0,
    knownKeysMark(initiativeId, held.subjectId) ?? '?',
    heldGroupBegan(initiativeId) ?? '?',
  ].join('|');
}

// A run starts again only when the keys it seals with change. An unfinished run goes again at most three
// times, 30 seconds apart.
function startSealing(fetcher: Fetcher, initiativeId: string): void {
  const keys = heldKeysOf(initiativeId);
  const s = sealingOf(initiativeId);
  if (!keys || s.run) return;
  if (s.keys === keys) {
    if (s.finished || s.runs >= RUNS_PER_KEYS || Date.now() < s.notBefore) return;
  } else {
    s.keys = keys;
    s.runs = 0;
  }
  s.runs += 1;
  s.finished = false;
  const show = (p: HistoryProgress) => {
    if (p.total === 0 && s.progress !== null && (p.waitingDocuments ?? 0) === (s.progress.waitingDocuments ?? 0)) return;
    s.progress = p;
    s.listeners.forEach((l) => l());
  };
  s.run = sealGroupHistory(fetcher, initiativeId, show).then((p) => {
    show(p);
    s.finished = p.finished;
  }, () => undefined).finally(() => {
    s.run = null;
    s.notBefore = Date.now() + RETRY_GAP_MS;
    if (heldKeysOf(initiativeId) !== s.keys) startSealing(fetcher, initiativeId);
  });
}

export function HistorySealing({ initiativeId, enabled }: { initiativeId: string; enabled: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const on = enabled;
  const subscribe = useCallback((listener: () => void) => {
    const s = sealingOf(initiativeId);
    s.listeners.add(listener);
    return () => {
      s.listeners.delete(listener);
      if (s.listeners.size === 0 && s.progress?.finished) s.progress = null;
    };
  }, [initiativeId]);
  const progress = useSyncExternalStore(subscribe, () => sealingOf(initiativeId).progress);

  useEffect(() => {
    if (!on) return;
    const again = () => startSealing(authFetch, initiativeId);
    again();
    const offs = [subscribeGroupKeys(again), subscribeRoomKeys(again), subscribeVerifiedKeys(again), subscribeTeamKeys(again), subscribeKnownKeys(again)];
    return () => offs.forEach((off) => off());
  }, [on, authFetch, initiativeId]);

  if (!on || !progress) return null;
  const waiting = progress.waitingDocuments ?? 0;
  const waitingLine = waiting > 0 ? <p data-testid="history-waiting-documents">{t('historySealing.waitingDocuments', { count: waiting })}</p> : null;
  if (progress.finished && progress.total > 0) {
    return (
      <p className="text-muted text-[12px] mb-3" role="status" data-testid="history-sealing">
        {t('historySealing.done')}
      </p>
    );
  }
  if (progress.total === 0 || progress.done >= progress.total) {
    return waitingLine ? (
      <div className="text-muted text-[12px] mb-3" role="status" data-testid="history-sealing">
        {waitingLine}
      </div>
    ) : null;
  }
  return (
    <div className="text-muted text-[12px] mb-3" role="status" data-testid="history-sealing">
      <p>{t('historySealing.progress', { done: progress.done, total: progress.total })}</p>
      <p>{t('historySealing.continues')}</p>
      {waitingLine}
    </div>
  );
}
