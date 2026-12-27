// The page a lead's vouch QR code opens in the phone's browser. It reads the code from the link's
// fragment, removes it from the address bar, and trades it for a vouch kept in this browser, without a
// session. It shows no name.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Card } from '../components/ui';
import { parseVouchFragment } from '../features/vouch/phone';
import { scanVouch, type ScanResult } from '../features/vouch/scan';

type State = 'saving' | 'noCode' | ScanResult;

export default function VouchScan() {
  const { t } = useTranslation();
  const [state, setState] = useState<State>('saving');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const parsed = parseVouchFragment(window.location.hash);
    window.history.replaceState(null, '', window.location.pathname);
    if (!parsed) {
      setState('noCode');
      return;
    }
    void scanVouch(parsed).then(setState);
  }, []);

  const text: Record<State, string> = {
    saving: t('vouchScan.saving'),
    saved: t('vouchScan.savedEither'),
    expired: t('vouchScan.expired'),
    used: t('vouchScan.used'),
    alreadyVouched: t('vouchScan.alreadyVouched'),
    error: t('vouchScan.error'),
    noCode: t('vouchScan.noCode'),
  };
  const bad = state === 'expired' || state === 'used' || state === 'error';

  return (
    <Card>
      <h1 className="sr-only">{t('vouch.cta')}</h1>
      <p role="status" aria-live="polite" className={`text-[15px] leading-relaxed ${bad ? 'text-danger-fg' : ''}`}>
        {text[state]}
      </p>
    </Card>
  );
}
