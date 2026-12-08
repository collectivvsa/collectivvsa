// The in-app scanner for a vouch QR code shown by one of the organizers, full screen and naming nobody. It
// saves the vouch in the app's own storage on this device.
import { Suspense, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { IDetectedBarcode, IScannerError } from '@yudiel/react-qr-scanner';
import { Button, Dialog } from '../../components/ui';
import { QrScanner, isCodeReaderFailure } from '../../components/QrScanner';
import { anonymously, holdRequests, keepDistance } from '../../api/quiet';
import { parseVouchLink, scanVouch, type ScanResult } from './scan';
import { waitingVouchesKey } from './useAttachVouches';

const NO_CAMERA = new Set(['no-camera', 'unsupported', 'insecure-context']);

export function VouchScanner({ initiativeId, onClose }: { initiativeId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<'camera' | 'saving' | 'done'>('camera');
  const [result, setResult] = useState<{ text: string; bad: boolean } | null>(null);
  const [cameraProblem, setCameraProblem] = useState<string | null>(null);
  const alive = useRef(true);
  const busy = useRef(false);
  const spent = useRef<string | null>(null);

  // While the scanner is open, for up to five minutes, every request carrying the account is held. The
  // scan requests carry no session, wait a random gap after the account's last request, and are followed
  // by a random hold.
  useEffect(() => {
    alive.current = true;
    const release = holdRequests();
    return () => {
      alive.current = false;
      release();
    };
  }, []);

  async function handleScan(codes: IDetectedBarcode[]) {
    if (busy.current) return;
    const raw = codes[0]?.rawValue ?? '';
    const parsed = parseVouchLink(raw);
    if (!parsed || parsed.code === spent.current) return;
    busy.current = true;
    setPhase('saving');
    setResult(null);
    try {
      await keepDistance();
      if (!alive.current) return;
      const outcome: ScanResult = await anonymously(() => scanVouch(parsed));
      if (outcome === 'saved' || outcome === 'alreadyVouched') {
        void queryClient.invalidateQueries({ queryKey: waitingVouchesKey(parsed.initiativeId) });
      }
      if (!alive.current) return;
      if (outcome === 'saved') {
        setResult({ text: t(parsed.initiativeId === initiativeId ? 'vouchScan.savedMember' : 'vouchScan.savedEither'), bad: false });
        setPhase('done');
      } else if (outcome === 'alreadyVouched') {
        setResult({ text: t('vouchScan.alreadyVouched'), bad: false });
        setPhase('done');
      } else {
        spent.current = parsed.code;
        setResult({ text: t(`vouchScan.${outcome}`), bad: true });
        setPhase('camera');
      }
    } finally {
      busy.current = false;
    }
  }

  function handleError(err: IScannerError) {
    void isCodeReaderFailure(err).then((reader) =>
      setCameraProblem(
        t(reader ? 'vouchScan.readerFailed' : NO_CAMERA.has(err.kind) ? 'vouchScan.cameraMissing' : 'vouchScan.cameraBlocked'),
      ),
    );
  }

  return (
    <Dialog open onClose={onClose} fullScreen>
      <div className="mx-auto flex max-w-sm flex-col gap-4 pt-2">
        <h2 className="font-display text-[17px] font-semibold">{t('membership.scanCta')}</h2>
        {phase === 'camera' && !cameraProblem && (
          <div className="aspect-square w-full overflow-hidden rounded-md">
            <Suspense
              fallback={
                <p role="status" className="text-muted text-sm py-6 text-center">
                  {t('common.loading')}
                </p>
              }
            >
              <QrScanner onScan={(codes) => void handleScan(codes)} onError={handleError} formats={['qr_code']} />
            </Suspense>
          </div>
        )}
        {cameraProblem && (
          <p role="alert" className="text-danger-fg text-[14px] leading-relaxed">
            {cameraProblem}
          </p>
        )}
        <p role="status" aria-live="polite" className={`text-[15px] leading-relaxed ${result?.bad ? 'text-danger-fg' : ''}`}>
          {phase === 'saving' ? t('vouchScan.saving') : (result?.text ?? '')}
        </p>
        <div className="flex justify-end">
          <Button variant={phase === 'done' ? 'primary' : 'ghost'} onClick={onClose}>
            {t('common.closeAndBack')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
