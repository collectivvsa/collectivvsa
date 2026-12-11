// The vouching card for the organizers in a group without work-account verification, with how many people
// each of them vouched for this week, by handle, never who.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Dialog } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { getWeeklyVouches, mintVouchCode, vouchCodeStatus } from '../../api/vouch';

import { usePageVisible } from '../../lib/visibleTimers';
const CODE_LIFE_MS = 30_000;
const POLL_MS = 2_000;
const SAVED_PAUSE_MS = 3_000;
const ANNOUNCE_AT = new Set([30, 10]);

type Minted = Awaited<ReturnType<typeof mintVouchCode>>;

export function VouchCard({ initiativeId, windingDown }: { initiativeId: string; windingDown: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const weekly = useQuery({
    queryKey: ['vouch-weekly', initiativeId],
    queryFn: () => getWeeklyVouches(authFetch, initiativeId),
    staleTime: 60_000,
  });

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2">
        <div>
          <p className="text-[13px] leading-relaxed mb-3">{t('vouch.reminder')}</p>
          {!windingDown && <Button onClick={() => setOpen(true)}>{t('vouch.cta')}</Button>}
        </div>
        <NoteMark
          name="userCheckHat"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          tertiaryFill="var(--color-green)"
          quaternaryFill="var(--color-surface)"
          shadow="var(--mark-shadow)"
          {...cardMark('userCheckHat')}
        />
      </div>

      {weekly.data && weekly.data.leads.length > 0 && (
        <div className="mt-5 border-t border-border pt-3">
          <div className="font-display text-[14px] font-semibold mb-1">{t('vouch.weeklyHeading')}</div>
          <p className="text-muted text-[12px] leading-snug mb-2">{t('vouch.weeklyNote')}</p>
          <ul className="flex flex-col gap-1 text-[13px]">
            {weekly.data.leads.map((lead) => (
              <li key={lead.handle} className="flex justify-between gap-4 max-w-[320px]">
                <span className="font-mono">{lead.handle}</span>
                <span className="tabular-nums">{lead.count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open && !windingDown && (
        <VouchScreen
          initiativeId={initiativeId}
          onClose={() => {
            setOpen(false);
            void weekly.refetch();
          }}
        />
      )}
    </Card>
  );
}

// The vouching screen: a QR code that works once and lasts 30 seconds, replaced when it expires or is
// used, and how many vouches remain. It names nobody and asks to keep the screen awake while open.
function VouchScreen({ initiativeId, onClose }: { initiativeId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const [minted, setMinted] = useState<Minted | null>(null);
  const [saved, setSaved] = useState(false);
  const [remaining, setRemaining] = useState<{ remaining: number; limit: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const visible = usePageVisible();
  const [announced, setAnnounced] = useState('');
  const minting = useRef(false);
  const alive = useRef(true);

  const mint = useCallback(async () => {
    if (minting.current || !alive.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setMinted(null);
      setProblem(t('vouch.offline'));
      return;
    }
    minting.current = true;
    try {
      const next = await mintVouchCode(authFetch, initiativeId);
      if (!alive.current) return;
      setMinted(next);
      setSaved(false);
      setProblem(null);
      setRemaining({ remaining: next.remaining, limit: next.limit });
    } catch (err) {
      if (!alive.current) return;
      setMinted(null);
      if (err instanceof ApiError && err.code === 'vouch_limit') {
        const limit = (err.body as { limit?: number } | null)?.limit ?? remaining?.limit ?? 30;
        setRemaining({ remaining: 0, limit });
        setProblem(t('vouch.limit', { limit }));
      } else if (err instanceof ApiError && err.code === 'network_error') {
        setProblem(t('vouch.offline'));
      } else {
        setProblem(describeError(t, err, 'coOrganizer.errorGeneric'));
      }
    } finally {
      minting.current = false;
    }
  }, [authFetch, initiativeId, remaining?.limit, t]);

  useEffect(() => {
    alive.current = true;
    void mint();
    const back = () => void mint();
    window.addEventListener('online', back);
    return () => {
      alive.current = false;
      window.removeEventListener('online', back);
    };
  }, []);

  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
    return () => void lock?.release().catch(() => undefined);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const expiresAt = minted ? Date.parse(minted.expiresAt) : 0;
  const msLeft = minted && !saved ? Math.max(0, expiresAt - now) : 0;
  const secondsLeft = Math.ceil(msLeft / 1000);

  useEffect(() => {
    if (minted && !saved && ANNOUNCE_AT.has(secondsLeft)) setAnnounced(t('vouch.secondsLeft', { count: secondsLeft }));
  }, [minted, saved, secondsLeft, t]);

  useEffect(() => {
    if (minted && !saved && msLeft === 0 && visible) void mint();
  }, [minted, saved, msLeft, mint, visible]);

  useEffect(() => {
    if (!minted || saved || !visible) return;
    const timer = window.setInterval(async () => {
      try {
        const status = await vouchCodeStatus(authFetch, initiativeId, minted.code);
        if (!alive.current) return;
        setRemaining({ remaining: status.remaining, limit: status.limit });
        if (status.status === 'saved') setSaved(true);
      } catch {
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [authFetch, initiativeId, minted, saved, visible]);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => void mint(), SAVED_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [saved, mint]);

  const RING = 2 * Math.PI * 46;
  return (
    <Dialog open onClose={onClose} maxWidthClass="max-w-sm">
      <p className="text-[14px] leading-relaxed mb-4">{t('vouch.intro')}</p>
      <div className="relative mx-auto mb-4 aspect-square w-full max-w-[300px]">
        {minted && !saved && (
          <>
            <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full" aria-hidden="true">
              <g transform="rotate(-90 50 50)">
              <circle cx="50" cy="50" r="46" fill="none" stroke="var(--color-border)" strokeOpacity="0.15" strokeWidth="3" />
              <circle
                cx="50"
                cy="50"
                r="46"
                fill="none"
                stroke="var(--color-gold)"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={RING}
                strokeDashoffset={RING * (1 - msLeft / CODE_LIFE_MS)}
              />
              </g>
            </svg>
            <img
              src={`data:image/png;base64,${minted.qrCodePngBase64}`}
              alt=""
              className="absolute inset-[12%] h-[76%] w-[76%] rounded-sm bg-white [image-rendering:pixelated]"
            />
          </>
        )}
        {saved && (
          <div className="absolute inset-0 flex items-center justify-center text-center px-6">
            <p className="text-success-fg font-semibold text-[15px]">{t('vouch.saved')}</p>
          </div>
        )}
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {saved ? t('vouch.saved') : announced}
      </p>
      {problem && (
        <p role="alert" className="text-danger-fg text-[13px] mb-3">
          {problem}
        </p>
      )}
      {remaining && remaining.remaining > 0 && (
        <p className="text-muted text-[13px] mb-4">{t('vouch.remaining', { count: remaining.remaining })}</p>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          {t('common.closeAndBack')}
        </Button>
      </div>
    </Dialog>
  );
}
