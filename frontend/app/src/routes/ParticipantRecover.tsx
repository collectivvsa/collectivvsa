// Getting back into a member account: with the recovery code, with a link emailed to the member's own
// notification contact, or by asking for that link. It does not sign them in.
import { useEffect, useState } from 'react';
import { PASSWORD_MIN } from '../auth/passwordRule';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card, Field, TextInput } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import { signInCode } from '../auth/signInIdentifier';
import { requestRecoveryLink } from '../api/participants';
import { recoverWithCode, resetWithLink } from '../auth/memberRecovery';
import { markAfterReset } from '../crypto/afterReset';
import { RecoveryCodeCard } from '../components/RecoveryCodeCard';

type Mode = 'code' | 'contact' | 'link';

export default function ParticipantRecover() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const tokenFromLink = searchParams.get('token');
  const via = searchParams.get('via');
  const [mode] = useState<Mode>(tokenFromLink ? 'link' : via === 'contact' ? 'contact' : 'code');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState<{ initiativeId: string; username: string | null; recoveryCode: string } | null>(
    null,
  );

  // A link's token is removed from the address bar as soon as it is read, and kept only in this page's
  // memory.
  useEffect(() => {
    if (!tokenFromLink) return;
    const next = new URLSearchParams(searchParams);
    next.delete('token');
    setSearchParams(next, { replace: true });
  }, []);
  const [heldToken] = useState(tokenFromLink ?? '');

  // With the code, the member's key is opened with it and locked under the new password and a new code
  // made here. The password and the code stay in this browser, and only derived values and locked keys are
  // sent.
  async function submitCode() {
    setError('');
    if (!code.trim() || !password) {
      setError(t('recoveryCode.recoverErrorMissing'));
      return;
    }
    if (password.length < PASSWORD_MIN) {
      setError(t('recoveryCode.errorPasswordShort'));
      return;
    }
    setBusy(true);
    try {
      setDone(await recoverWithCode(code.trim(), password));
    } catch (err) {
      setError(describe(err, t('recoveryCode.recoverError')));
    } finally {
      setBusy(false);
    }
  }

  // With the emailed link, a new key pair and code are made here, and a mark in this tab's session storage
  // lets the invite words box say why the words are asked for again.
  async function submitLink() {
    setError('');
    if (!password) {
      setError(t('recoveryCode.recoverErrorMissing'));
      return;
    }
    if (password.length < PASSWORD_MIN) {
      setError(t('recoveryCode.errorPasswordShort'));
      return;
    }
    setBusy(true);
    try {
      const reset = await resetWithLink(heldToken, password);
      markAfterReset(reset.initiativeId);
      setDone(reset);
    } catch (err) {
      setError(describe(err, t('recoveryCode.linkError')));
    } finally {
      setBusy(false);
    }
  }

  // Asking for the link sends the invite code and username, and the answer is the same whatever the server
  // found.
  async function requestLink() {
    setError('');
    if (!inviteCode.trim() || !username.trim()) {
      setError(t('recoveryCode.contactErrorMissing'));
      return;
    }
    setBusy(true);
    try {
      await requestRecoveryLink({
        initiativeId: signInCode(inviteCode),
        username: username.trim(),
      });
      setSent(true);
    } catch (err) {
      setError(describe(err, t('recoveryCode.recoverError')));
    } finally {
      setBusy(false);
    }
  }

  function describe(err: unknown, refused: string): string {
    if (!(err instanceof ApiError)) return describeError(t, err, 'recoveryCode.recoverErrorGeneric');
    return err.code === 'invalid_code' || err.code === 'invalid_token'
      ? refused
      : describeError(t, err, 'recoveryCode.recoverErrorGeneric');
  }

  if (done) {
    return (
      <Card>
        <div className="font-display text-xl font-semibold mb-1">{t('recoveryCode.recoverHeading')}</div>
        <p className="text-muted text-[13px] mb-4">{t('recoveryCode.recoverDone')}</p>
        <RecoveryCodeCard code={done.recoveryCode} />
        <Button
          onClick={() =>
            navigate('/participant/login', {
              state: { initiativeId: done.initiativeId, ...(done.username ? { username: done.username } : {}) },
            })
          }
        >
          {t('participantLogin.submitCta')}
        </Button>
      </Card>
    );
  }

  if (sent) {
    return (
      <Card>
        <div className="font-display text-xl font-semibold mb-1">{t('recoveryCode.contactHeading')}</div>
        <p className="text-[13px] leading-relaxed mb-4">{t('recoveryCode.contactSent')}</p>
        <p className="text-[12px] leading-relaxed text-danger-fg mb-5">{t('recoveryCode.contactWorkWarning')}</p>
        <Button variant="ghost" onClick={() => navigate('/participant/login')}>
          {t('participantLogin.backCta')}
        </Button>
      </Card>
    );
  }

  const heading =
    mode === 'link' ? t('recoveryCode.linkHeading')
    : mode === 'contact' ? t('recoveryCode.contactHeading')
    : t('recoveryCode.recoverHeading');
  const body =
    mode === 'link' ? t('recoveryCode.linkBody')
    : mode === 'contact' ? t('recoveryCode.contactBody')
    : t('recoveryCode.recoverBody');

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
        <Field label={t('recoveryCode.recoverCodeLabel')} htmlFor="recover-code">
          <TextInput
            id="recover-code"
            className="font-mono"
            autoComplete="off"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
      )}

      {mode === 'contact' && (
        <>
          <Field label={t('recoveryCode.contactInviteLabel')} htmlFor="recover-invite">
            <TextInput
              id="recover-invite"
              className="font-mono"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
            />
          </Field>
          <Field label={t('recoveryCode.contactUsernameLabel')} htmlFor="recover-username">
            <TextInput id="recover-username" value={username} onChange={(e) => setUsername(e.target.value)} />
          </Field>
        </>
      )}

      {mode !== 'contact' && (
        <Field label={t('recoveryCode.recoverPasswordLabel')} htmlFor="recover-password">
          <TextInput
            id="recover-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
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
              ? t('recoveryCode.contactSending')
              : t('recoveryCode.recoverBusy')
            : mode === 'contact'
              ? t('recoveryCode.contactSend')
              : t('recoveryCode.recoverCta')}
        </Button>
        <Button variant="ghost" onClick={() => navigate('/participant/login')}>
          {t('participantLogin.backCta')}
        </Button>
      </div>

    </Card>
  );
}
