// For the organizers on a strike day: starting, pausing and printing the check-in code, and the number of
// members checked in. Only that count is shown, never who checked in.
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { isEventWindowOpen } from '../eventOver';
import { Mark } from '../../components/marks';
import { NextUpdate } from '../../components/NextUpdate';
import { useCountsRefresh } from '../../api/countsRefresh';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { getCheckinCode, rotateCheckin, startCheckin, stopCheckin } from '../../api/checkin';
import { getVerifiedCheckinCode, rotateVerifiedCheckin, startVerifiedCheckin, stopVerifiedCheckin } from '../../api/verifiedEvents';
import { refreshVerifiedEvents, useVerifiedEvent } from '../verified/eventChannel';
import { writeAndPrint } from '../../lib/printWindow';
import type { CheckinCodeResult, InitiativeSummary } from '../../api/types';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function printCheckinCode(
  title: string,
  code: string,
  qrCodePngBase64: string,
  labels: { heading: string; instructions: string; close: string },
): boolean {
  const win = window.open('', '_blank', 'width=520,height=680');
  if (!win) {
    return false;
  }
  writeAndPrint(
    win,
    `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; text-align: center; padding: 40px 24px; color: #111; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .heading { font-size: 15px; color: #444; margin: 0 0 28px; }
  img { width: 300px; height: 300px; image-rendering: pixelated; }
  .code { font-family: ui-monospace, monospace; font-size: 64px; letter-spacing: 10px; margin: 20px 0 8px; font-weight: 700; }
  .instructions { font-size: 16px; color: #333; max-width: 380px; margin: 0 auto; }
</style></head><body>
  <h1>${escapeHtml(title)}</h1>
  <div class="heading">${escapeHtml(labels.heading)}</div>
  <img src="data:image/png;base64,${qrCodePngBase64}" alt="">
  <div class="code">${escapeHtml(code)}</div>
  <div class="instructions">${escapeHtml(labels.instructions)}</div>
</body></html>`,
    labels.close,
  );
  return true;
}

// Start, new code and stop each send only the request. The server makes the code and its QR image, and a
// check-in can be started only inside the strike's window.
export function Checkin({
  initiativeId,
  title,
  checkinActive,
  checkedInCount,
  checkedInPart,
  nextMarkInMs,
  strikeDate,
  strikeEnd,
  windingDown = false,
}: {
  initiativeId: string;
  title: string;
  checkinActive: boolean;
  checkedInCount: number;
  checkedInPart?: string | null;
  nextMarkInMs?: number | null;
  strikeDate?: string | null;
  strikeEnd?: string | null;
  windingDown?: boolean;
}) {
  const { t } = useTranslation();
  const refreshCounts = useCountsRefresh(initiativeId);
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();

  const verified = useVerifiedEvent();
  const codeKey = [verified ? 'verified-checkin-code' : 'checkin-code', initiativeId];
  const codeQuery = useQuery<CheckinCodeResult>({
    queryKey: codeKey,
    queryFn: () => (verified ? getVerifiedCheckinCode(authFetch, initiativeId) : getCheckinCode(authFetch, initiativeId)),
    enabled: checkinActive,
    staleTime: Infinity,
  });

  function patchInitiativeCache(patch: Partial<InitiativeSummary>) {
    if (verified) {
      refreshVerifiedEvents(queryClient, initiativeId);
      return;
    }
    queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) => (old ? { ...old, ...patch } : old));
  }
  function setCode(result: CheckinCodeResult) {
    queryClient.setQueryData<CheckinCodeResult>(codeKey, result);
  }
  function refreshDataTab() {
    void queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
    void queryClient.invalidateQueries({ queryKey: ['initiative-data-key', initiativeId] });
  }

  const start = useMutation({
    mutationFn: () => (verified ? startVerifiedCheckin(authFetch, initiativeId) : startCheckin(authFetch, initiativeId)),
    onSuccess: (result) => {
      setCode(result);
      patchInitiativeCache({ checkinEnabled: true, checkinActive: true, checkinStartedAt: new Date().toISOString() });
      refreshDataTab();
    },
  });

  const rotate = useMutation({
    mutationFn: () => (verified ? rotateVerifiedCheckin(authFetch, initiativeId) : rotateCheckin(authFetch, initiativeId)),
    onSuccess: (result) => {
      setCode(result);
      refreshDataTab();
    },
  });

  const stop = useMutation({
    mutationFn: () => (verified ? stopVerifiedCheckin(authFetch, initiativeId) : stopCheckin(authFetch, initiativeId)),
    onSuccess: () => {
      setCode({ code: null, qrCodePngBase64: null });
      patchInitiativeCache({ checkinActive: false });
      refreshDataTab();
    },
  });

  const busy = start.isPending || rotate.isPending || stop.isPending;
  const canStart = isEventWindowOpen(strikeDate, strikeEnd);
  const mutationError = start.error ?? rotate.error ?? stop.error;
  const CODE_COPY: Record<string, string> = {
    checkin_window_closed: 'organizerCheckin.errorWindowClosed',
    no_strike_scheduled: 'organizerCheckin.errorNoStrike',
  };
  const errorText = mutationError
    ? mutationError instanceof ApiError && CODE_COPY[mutationError.code]
      ? t(CODE_COPY[mutationError.code]!)
      : describeError(t, mutationError, 'organizerCheckin.errorGeneric')
    : '';

  const code = codeQuery.data?.code ?? null;
  const qr = codeQuery.data?.qrCodePngBase64 ?? null;

  function handlePrint() {
    if (!code || !qr) return;
    const ok = printCheckinCode(title, code, qr, {
      heading: t('organizerCheckin.printHeading'),
      instructions: t('organizerCheckin.printInstructions'),
      close: t('common.closeAndBack'),
    });
    if (!ok) {
      window.alert(t('organizerCheckin.printBlocked'));
    }
  }

  if (!checkinActive && (windingDown || !canStart)) return null;

  return (
    <div>
      <div className="font-display text-sm font-semibold mb-1">{t('organizerCheckin.heading')}</div>
      <p className="text-muted text-xs mb-4">{t('organizerCheckin.body')}</p>
      {errorText && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">
          {errorText}
        </div>
      )}

      {!checkinActive ? (
        <Button onClick={() => start.mutate()} disabled={busy}>
          <Mark
            name="qr"
            className="h-10 w-auto shrink-0"
            fill="var(--mark-paper)"
            ink="var(--color-on-gold)"
            shadow="var(--color-on-gold)"
          />{' '}
          {t('organizerCheckin.startCta')}
        </Button>
      ) : code && qr ? (
        <div>
          <div className="flex items-start gap-4 mb-3">
            <img
              src={`data:image/png;base64,${qr}`}
              alt={t('organizerCheckin.qrAlt')}
              className="w-48 h-48 rounded bg-white p-1.5 shrink-0"
            />
            <div className="flex-1 min-w-0 flex flex-col gap-3">
              <div className="font-mono text-4xl text-gold-dim tracking-[6px] leading-none">{code}</div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={handlePrint} disabled={busy}>
                  <Mark
                    name="printer"
                    className="h-7 w-auto shrink-0"
                    fill="var(--mark-neutral)"
                    accent="var(--color-bg)"
                  />{' '}
                  {t('organizerCheckin.printCta')}
                </Button>
                {!windingDown && (
                  <Button variant="secondary" onClick={() => rotate.mutate()} disabled={busy}>
                    <Mark name="refresh" className="h-6 w-auto shrink-0" />{' '}
                    {t('organizerCheckin.rotateCta')}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button variant="secondary" onClick={() => stop.mutate()} disabled={busy}>
                  {t('organizerCheckin.stopCta')}
                </Button>
                <div
                  className="inline-flex items-baseline gap-2 rounded-md bg-green/10 border border-green/40 px-3 py-1.5"
                  role="status"
                  aria-live="polite"
                >
                  <span className="font-display text-2xl font-semibold text-green tabular-nums">{checkedInCount}</span>
                  <span className="text-sm text-text">{t('organizerCheckin.checkedInLabel')}</span>
                  {checkedInPart && <span className="text-sm text-muted">{checkedInPart}</span>}
                </div>
                <NextUpdate nextMarkInMs={nextMarkInMs} onMark={refreshCounts} />
              </div>
            </div>
          </div>
          <p className="text-muted text-xs">{t('organizerCheckin.stableNote')}</p>
        </div>
      ) : (
        <div className="text-muted text-[13px]">{t('organizerCheckin.loadingCode')}</div>
      )}
    </div>
  );
}
