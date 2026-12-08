// The push notification switch for this device. Turning it on asks the browser's permission, subscribes
// this browser and sends the server the subscription and this device's language. Turning it off removes
// both.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { deletePushSubscription, getVapidPublicKey, savePushSubscription, sendTestPush } from '../../api/push';
import { getLanguage } from '../../i18n/language';

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function pushSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    typeof window !== 'undefined' &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function PushToggle() {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const supported = pushSupported();

  const publicKeyQuery = useQuery({
    queryKey: ['push-public-key'],
    queryFn: () => getVapidPublicKey(authFetch),
    enabled: supported,
    retry: false,
    staleTime: Infinity,
  });

  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const [tested, setTested] = useState<'shown' | 'sent' | null>(null);

  useEffect(() => {
    if (!supported) return;
    let done = false;
    const settle = (v: boolean) => {
      if (!done) {
        done = true;
        setSubscribed(v);
      }
    };
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => settle(Boolean(sub)))
      .catch(() => settle(false));
    const timer = setTimeout(() => settle(false), 3000);
    if (typeof Notification !== 'undefined') setDenied(Notification.permission === 'denied');
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [supported]);

  const enable = useCallback(async () => {
    const publicKey = publicKeyQuery.data;
    if (!publicKey) return;
    setBusy(true);
    setError('');
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setDenied(permission === 'denied');
        setError(t('push.permissionDenied'));
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await savePushSubscription(authFetch, sub.toJSON(), getLanguage());
      setSubscribed(true);
    } catch {
      setError(t('push.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }, [authFetch, publicKeyQuery.data, t]);

  // Shows a sample notification from this device's own service worker. Nothing is sent.
  const showHere = useCallback(async () => {
    setBusy(true);
    setError('');
    setTested(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(t('push.testLocalTitle'), { body: t('push.testLocalBody'), icon: '/pwa-192x192.png' });
      setTested('shown');
    } catch {
      setError(t('push.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }, [t]);

  // Asks the server to push one sample notification to this device's subscription alone.
  const sendTest = useCallback(async () => {
    setBusy(true);
    setError('');
    setTested(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) {
        setSubscribed(false);
        setError(t('push.errorNoSubscription'));
        return;
      }
      await sendTestPush(authFetch, sub.endpoint);
      setTested('sent');
    } catch {
      setError(t('push.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }, [authFetch, t]);

  const disable = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const { endpoint } = sub;
        await sub.unsubscribe();
        await deletePushSubscription(authFetch, endpoint);
      }
      setSubscribed(false);
    } catch {
      setError(t('push.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }, [authFetch, t]);

  if (!supported) {
    return (
      <Card>
        <div className="font-display text-base font-semibold mb-1">{t('push.heading')}</div>
        <p className="text-muted text-xs">{t('push.unsupported')}</p>
      </Card>
    );
  }
  if (publicKeyQuery.data === null) return null;
  if (publicKeyQuery.isLoading || subscribed === null) {
    return (
      <Card>
        <div className="font-display text-base font-semibold mb-1">{t('push.heading')}</div>
        <p className="text-muted text-xs">{t('organizerDashboard.loading')}</p>
      </Card>
    );
  }

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4 mb-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('push.heading')}</div>
          <p className="text-muted text-xs mb-1">{t('push.body')}</p>
          <p className="text-muted text-[13px]">
            {t('push.currentStatus', { status: t(`push.status.${subscribed ? 'on' : 'off'}`) })}
          </p>
        </div>
        <NoteMark
          name="bellDot"
          className="shrink-0"
          fill="var(--mark-gold)"
          secondaryFill="var(--color-red)"
          shadow="var(--mark-shadow)"
          {...cardMark('bellDot')}
        />
      </div>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">
          {error}
        </div>
      )}
      {denied && !subscribed && <p className="text-muted text-xs mb-3">{t('push.permissionDeniedHint')}</p>}
      {tested && (
        <p role="status" className="text-[13px] leading-relaxed mb-3">
          {t(tested === 'shown' ? 'push.testLocalDone' : 'push.testSentDone')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {subscribed ? (
          <Button variant="secondary" onClick={() => void disable()} disabled={busy}>
            {busy ? t('push.working') : t('push.disableCta')}
          </Button>
        ) : (
          <Button onClick={() => void enable()} disabled={busy || denied}>
            {busy ? t('push.working') : t('push.enableCta')}
          </Button>
        )}
        {subscribed && (
          <>
            <Button variant="secondary" onClick={() => void showHere()} disabled={busy}>
              {t('push.testLocalCta')}
            </Button>
            <Button variant="secondary" onClick={() => void sendTest()} disabled={busy}>
              {t('push.testSendCta')}
            </Button>
          </>
        )}
      </div>
      {subscribed && <p className="text-muted text-[11px] mt-2">{t('push.testHint')}</p>}
    </Card>
  );
}
