// The strike check-in for a member: scan the check-in QR code or type the code. A code that cannot be sent
// yet is kept on this device and sent when the connection returns.
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import type { IDetectedBarcode, IScannerError } from '@yudiel/react-qr-scanner';
import { Button, Card, TextInput } from '../../components/ui';
import { QrScanner, isCodeReaderFailure } from '../../components/QrScanner';
import { useCheckinSubmit } from './useCheckinSubmit';

type Mode = 'idle' | 'scanning' | 'manual';

const KNOWN_CHECKIN_ERROR_CODES = ['incorrect_code', 'checkin_not_active', 'too_many_attempts', 'checkin_queue_unavailable'];
const KNOWN_SCAN_ERROR_KINDS = ['permission-denied', 'no-camera', 'in-use', 'insecure-context', 'unsupported'];

export function Checkin({
  embedded = false,
  flush = false,
  session,
}: {
  embedded?: boolean;
  flush?: boolean;
  session?: string;
}) {
  const { t } = useTranslation();
  const { submit, pendingCount, lastBackgroundConfirmation, lastBackgroundRejection } = useCheckinSubmit(session);

  const [mode, setMode] = useState<Mode>('idle');
  const [manualCode, setManualCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'pending' | 'confirmed' | 'queued'>('pending');
  const [scanError, setScanError] = useState('');

  useEffect(() => {
    if (status === 'confirmed') return;
    if (lastBackgroundConfirmation) {
      setStatus('confirmed');
      setError('');
      return;
    }
    if (!lastBackgroundRejection) return;
    const code = lastBackgroundRejection.code;
    setStatus('pending');
    setError(t(`checkin.error.${KNOWN_CHECKIN_ERROR_CODES.includes(code) ? code : 'generic'}`, { code }));
    setMode('manual');
  }, [lastBackgroundConfirmation, lastBackgroundRejection, status, t]);

  async function handleSubmit(code: string) {
    setError('');
    setScanError('');
    setBusy(true);
    setMode('idle');
    try {
      const result = await submit(code);
      if (result.status === 'confirmed') {
        setStatus('confirmed');
      } else if (result.status === 'queued') {
        setStatus('queued');
      } else {
        const errorKey = KNOWN_CHECKIN_ERROR_CODES.includes(result.error.code) ? result.error.code : 'generic';
        setError(t(`checkin.error.${errorKey}`, { code: result.error.code }));
        setMode('manual');
      }
    } finally {
      setBusy(false);
    }
  }

  function handleScan(detectedCodes: IDetectedBarcode[]) {
    const value = detectedCodes[0]?.rawValue.trim();
    if (value) {
      void handleSubmit(value);
    }
  }

  function handleScanError(err: IScannerError) {
    setMode('manual');
    void isCodeReaderFailure(err).then((reader) => {
      const kind = reader ? 'reader' : KNOWN_SCAN_ERROR_KINDS.includes(err.kind) ? err.kind : 'unknown';
      setScanError(t(`checkin.scanError.${kind}`));
    });
  }

  const shell = (content: ReactNode) =>
    embedded ? (
      <div className={`${flush ? '' : 'mt-4 '}pt-4 border-t border-border`}>{content}</div>
    ) : (
      <Card className="mb-5">{content}</Card>
    );

  if (status === 'confirmed') {
    return shell(<div role="status" className="text-green text-sm">{t('checkin.confirmedNotice')}</div>);
  }

  if (status === 'queued') {
    return shell(<div role="status" className="text-gold text-sm">{t('checkin.queuedNotice')}</div>);
  }

  return shell(
    <>
      <div className="font-display text-base font-semibold mb-1">{t('checkin.heading')}</div>
      <p className="text-muted text-xs mb-4">{t('checkin.body')}</p>

      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">{error}</div>}
      {scanError && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">{scanError}</div>}
      {pendingCount > 0 && (
        <div className="text-muted text-xs mb-3">{t('checkin.pendingCount', { count: pendingCount })}</div>
      )}

      {mode === 'scanning' && (
        <div className="mb-4 rounded-md overflow-hidden max-w-xs">
          <Suspense
            fallback={
              <p role="status" className="text-muted text-sm py-6 text-center">
                {t('common.loading')}
              </p>
            }
          >
            <QrScanner onScan={handleScan} onError={handleScanError} formats={['qr_code']} />
          </Suspense>
        </div>
      )}

      {mode === 'manual' ? (
        <div className="flex gap-2">
          <TextInput
            aria-label={t('checkin.codeLabel')}
            className="font-mono"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder={t('checkin.codePlaceholder')}
          />
          <Button onClick={() => handleSubmit(manualCode.trim())} disabled={busy || !manualCode.trim()}>
            {busy ? t('checkin.confirmCtaBusy') : t('checkin.confirmCta')}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-3">
          {mode !== 'scanning' && (
            <Button onClick={() => setMode('scanning')}>
              <Mark
                name="qr"
                className="h-10 w-auto shrink-0"
                fill="var(--mark-paper)"
                ink="var(--color-on-gold)"
                shadow="var(--color-on-gold)"
              />{' '}
              {t('checkin.scanCta')}
            </Button>
          )}
          <Button variant="secondary" onClick={() => setMode('manual')}>
            {t('checkin.manualCta')}
          </Button>
        </div>
      )}
    </>,
  );
}
