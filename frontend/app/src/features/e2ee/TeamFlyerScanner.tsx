// Scans a flyer's QR code to check someone on the organizing team: the join link carries, after the "#",
// the fingerprint of the signing key of whoever made the flyer.
import { Suspense, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { IDetectedBarcode, IScannerError } from '@yudiel/react-qr-scanner';
import { Button, Dialog } from '../../components/ui';
import { QrScanner, isCodeReaderFailure } from '../../components/QrScanner';
import { useAuth } from '../../auth/AuthContext';
import { signerInFragment } from '../../crypto/inviteWords';
import { checkSignerFromFlyer } from '../../crypto/teamKeyStore';

const NO_CAMERA = new Set(['no-camera', 'unsupported', 'insecure-context']);

// Reads only the path and the part after the "#" of a scanned link. Only this group's own join link
// counts.
export function flyerSignerIn(raw: string, initiativeId: string): { fingerprint: string | null } | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const joined = /^\/join\/([^/]+)\/?$/.exec(url.pathname);
  if (!joined) return null;
  let code: string;
  try {
    code = decodeURIComponent(joined[1]!);
  } catch {
    return { fingerprint: null };
  }
  return { fingerprint: code === initiativeId ? signerInFragment(url.hash.replace(/^#/, '')) : null };
}

// The fingerprint itself is not sent. A match is kept in the member's sealed memory of keys.
export function TeamFlyerScanner({ initiativeId, subjectId, onClose, onChecked }: { initiativeId: string; subjectId: string; onClose: () => void; onChecked: () => void }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const [result, setResult] = useState<string | null>(null);
  const [cameraProblem, setCameraProblem] = useState<string | null>(null);
  const busy = useRef(false);
  const spent = useRef<string | null>(null);

  async function handleScan(codes: IDetectedBarcode[]) {
    const raw = codes[0]?.rawValue ?? '';
    if (busy.current || raw === spent.current) return;
    const found = flyerSignerIn(raw, initiativeId);
    if (!found) return;
    spent.current = raw;
    if (!found.fingerprint) {
      setResult(t('teamKeyCheck.scanNoMatch'));
      return;
    }
    busy.current = true;
    try {
      const outcome = await checkSignerFromFlyer(authFetch, { initiativeId, subjectId }, found.fingerprint);
      if (outcome === 'checked' || outcome === 'not-needed') {
        onChecked();
        return;
      }
      setResult(t(outcome === 'not-enough' ? 'teamKeyCheck.scanNotEnough' : 'teamKeyCheck.scanNoMatch'));
    } catch {
      spent.current = null;
      setResult(t('teamKeyCheck.scanNoMatch'));
    } finally {
      busy.current = false;
    }
  }

  function handleError(err: IScannerError) {
    void isCodeReaderFailure(err).then((reader) =>
      setCameraProblem(
        t(reader ? 'teamKeyCheck.readerFailed' : NO_CAMERA.has(err.kind) ? 'teamKeyCheck.cameraMissing' : 'vouchScan.cameraBlocked'),
      ),
    );
  }

  return (
    <Dialog open onClose={onClose} fullScreen>
      <div className="mx-auto flex max-w-sm flex-col gap-4 pt-2" data-testid="team-flyer-scanner">
        <h2 className="font-display text-[17px] font-semibold">{t('teamKeyCheck.scanHeading')}</h2>
        <p className="text-[14px] leading-relaxed">{t('teamKeyCheck.scanBody')}</p>
        {!cameraProblem && (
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
        <p role="status" aria-live="polite" className="text-danger-fg text-[15px] leading-relaxed">
          {result ?? ''}
        </p>
        <div className="flex justify-end">
          <Button variant="ghost" onClick={onClose}>
            {t('common.closeAndBack')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
