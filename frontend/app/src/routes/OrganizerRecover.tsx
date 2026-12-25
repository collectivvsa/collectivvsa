// Getting a new organizer key after losing one: with the recovery code, with a link emailed to the
// organizer's own notification contact, or by asking for that link. It does not sign them in.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, CopyRow, Field, TextInput } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import { signInCode } from '../auth/signInIdentifier';
import { requestOrganizerRecoveryLink } from '../api/auth';
import { recoverOrganizerWithCode, resetOrganizerWithLink } from '../auth/organizerRecovery';
import { markAfterReset } from '../crypto/afterReset';

type Mode = 'code' | 'contact' | 'link';

export default function OrganizerRecover() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const tokenFromLink = searchParams.get('token');
  const via = searchParams.get('via');
  const [mode] = useState<Mode>(tokenFromLink ? 'link' : via === 'contact' ? 'contact' : 'code');
  const [code, setCode] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState<{ initiativeId: string; organizerKey: string; recoveryCode: string } | null>(null);

  // A link's token is removed from the address bar as soon as it is read, and kept only in this page's
  // memory.
  useEffect(() => {
    if (!tokenFromLink) return;
    const next = new URLSearchParams(searchParams);
    next.delete('token');
    setSearchParams(next, { replace: true });
  }, []);
  const [heldToken] = useState(tokenFromLink ?? '');

  function describe(err: unknown, refused: string): string {
    if (!(err instanceof ApiError)) return describeError(t, err, 'organizerRecover.errorGeneric');
    return err.code === 'invalid_code' || err.code === 'invalid_token'
      ? refused
      : describeError(t, err, 'organizerRecover.errorGeneric');
  }

  // With the code, the new organizer key and recovery code are made in this browser, and only derived
  // values and locked keys are sent.
  async function submitCode() {
    setError('');
    if (!code.trim()) {
      setError(t('organizerRecover.errorMissing'));
      return;
    }
    setBusy(true);
    try {
      setDone(await recoverOrganizerWithCode(code.trim()));
    } catch (err) {
      setError(describe(err, t('organizerRecover.error')));
    } finally {
      setBusy(false);
    }
  }

  // With the emailed link, a new key pair, organizer key and recovery code are made here, and a mark in
  // this tab's session storage lets the invite words box say why the words are asked for again.
  async function submitLink() {
    setError('');
    setBusy(true);
    try {
      const reset = await resetOrganizerWithLink(heldToken);
      markAfterReset(reset.initiativeId);
      setDone(reset);
    } catch (err) {
      setError(describe(err, t('organizerRecover.linkError')));
    } finally {
      setBusy(false);
    }
  }

  // Asking for the link sends only the invite code, and the answer is the same whatever the server found.
  async function requestLink() {
    setError('');
    if (!inviteCode.trim()) {
      setError(t('organizerRecover.contactErrorMissing'));
      return;
    }
    setBusy(true);
    try {
      await requestOrganizerRecoveryLink({ initiativeId: signInCode(inviteCode) });
      setSent(true);
    } catch (err) {
      setError(describe(err, t('organizerRecover.error')));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Card>
        <div className="font-display text-xl font-semibold mb-1">{t('organizerRecover.doneHeading')}</div>
        <p className="text-muted text-[13px] mb-5">{t('organizerRecover.doneBody')}</p>
        <Field label={t('organizerRecover.keyLabel')}>
          <CopyRow value={done.organizerKey} />
        </Field>
        <Field label={t('organizerRecover.newCodeLabel')}>
          <CopyRow value={done.recoveryCode} />
        </Field>
        <p className="text-muted text-[12px] leading-relaxed mb-5">{t('organizerRecover.newCodeNote')}</p>
        <Button onClick={() => navigate('/organizer/login', { state: { initiativeId: done.initiativeId } })}>
          {t('organizerRecover.signInCta')}
        </Button>
      </Card>
    );
  }

  if (sent) {
    return (
      <Card>
        <div className="font-display text-xl font-semibold mb-1">{t('organizerRecover.contactHeading')}</div>
        <p className="text-[13px] leading-relaxed mb-4">{t('organizerRecover.contactSent')}</p>
        <p className="text-[12px] leading-relaxed text-danger-fg mb-5">{t('organizerRecover.contactWorkWarning')}</p>
        <Button variant="ghost" onClick={() => navigate('/organizer/login')}>
          {t('organizerRecover.backCta')}
        </Button>
      </Card>
    );
  }

  const heading =
    mode === 'link' ? t('organizerRecover.linkHeading')
    : mode === 'contact' ? t('organizerRecover.contactHeading')
    : t('organizerRecover.heading');
  const body =
    mode === 'link' ? t('organizerRecover.linkBody')
    : mode === 'contact' ? t('organizerRecover.contactBody')
    : t('organizerRecover.body');

  return (
    <Card>
      <div className="font-display text-xl font-semibold mb-1">{heading}</div>
      <p className="text-muted text-[13px] mb-4">{body}</p>
      {mode === 'link' && <p className="text-[12px] leading-relaxed text-danger-fg mb-4">{t('inviteWords.resetWarning')}</p>}
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
          {error}
        </div>
      )}

      {mode === 'code' && (
        <Field label={t('organizerRecover.codeLabel')} htmlFor="organizer-recover-code">
          <TextInput
            id="organizer-recover-code"
            className="font-mono"
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
      )}

      {mode === 'contact' && (
        <Field label={t('organizerRecover.contactInviteLabel')} htmlFor="organizer-recover-invite">
          <TextInput
            id="organizer-recover-invite"
            className="font-mono"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
          />
        </Field>
      )}

      <div className="flex flex-wrap gap-3">
        <Button
          onClick={() => void (mode === 'contact' ? requestLink() : mode === 'link' ? submitLink() : submitCode())}
          disabled={busy}
        >
          {busy
            ? mode === 'contact'
              ? t('organizerRecover.contactSending')
              : t('organizerRecover.busy')
            : mode === 'contact'
              ? t('organizerRecover.contactSend')
              : mode === 'link'
                ? t('organizerRecover.linkCta')
                : t('organizerRecover.cta')}
        </Button>
        <Button variant="ghost" onClick={() => navigate('/organizer/login')}>
          {t('organizerRecover.backCta')}
        </Button>
      </div>

    </Card>
  );
}
