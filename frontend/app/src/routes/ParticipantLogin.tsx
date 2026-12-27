// The member sign-in: invite code, username and password. The password stays in this browser, and only a
// sign-in value derived from it is sent.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button, Card, Field, TextInput } from '../components/ui';
import { RecoverOptions } from '../components/RecoverOptions';
import { useAuth } from '../auth/AuthContext';
import { signInCode, splitSignInIdentifier } from '../auth/signInIdentifier';
import { ApiError, apiFetch, describeError } from '../api/client';
import { signInMember } from '../auth/memberSignIn';
import { RecoveryCodeCard } from '../components/RecoveryCodeCard';
import { acknowledgeRecoveryCode } from '../api/participants';
import { formatDateTime } from '../i18n/dates';

interface ParticipantLoginLocationState {
  initiativeId?: string;
  username?: string;
  justSignedUp?: boolean;
  recoveryCode?: string | null;
  prefillCode?: string;
}

export default function ParticipantLogin() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  // A recovery code or username handed over by an earlier page is kept in this page's memory and removed
  // from the history entry.
  const [handoff] = useState<ParticipantLoginLocationState>(() => (location.state as ParticipantLoginLocationState | null) ?? {});
  const [handedRecoveryCode] = useState<string | null>(() => handoff.recoveryCode ?? null);
  useEffect(() => {
    const state = location.state as ParticipantLoginLocationState | null;
    if (state?.recoveryCode || state?.username) {
      navigate(`${location.pathname}${location.search}`, { replace: true, state: { ...state, recoveryCode: undefined, username: undefined } });
    }
  }, [location.state, location.pathname, location.search, navigate]);
  const initiativeIdLocked = Boolean(handoff.initiativeId);
  const usernameLocked = Boolean(handoff.username);
  const params = useParams<{ code?: string }>();

  const [initiativeId, setInitiativeId] = useState(handoff.initiativeId ?? params.code ?? handoff.prefillCode ?? '');
  const [username, setUsername] = useState(handoff.username ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [savedRecoveryCode, setSavedRecoveryCode] = useState(false);

  const combined = splitSignInIdentifier(username.trim());
  const shownInitiativeId = combined ? combined.code : initiativeId;

  const recoveryCode = handoff.justSignedUp ? (handoff.recoveryCode ?? handedRecoveryCode) : null;
  const notice = handoff.justSignedUp
    ? t('participantLogin.noticeSignedUp')
    : initiativeIdLocked
      ? t('participantLogin.noticeAlreadyJoined')
      : null;

  // After sign-in, the member's private key is opened with the password and held. A "saved my recovery
  // code" answer given before signing in is sent once the session exists.
  async function submit() {
    setError('');
    const cleanId = combined?.code ?? signInCode(initiativeId);
    const cleanUsername = (combined?.username ?? username).trim();
    if (!cleanId || !cleanUsername || !password) {
      setError(t('participantLogin.errorMissingFields'));
      return;
    }

    setBusy(true);
    try {
      const signedIn = await signInMember({ initiativeId: cleanId, username: cleanUsername, password });
      const result = signedIn.result;
      login({ role: 'participant', initiativeId: cleanId, accessToken: result.accessToken });
      try {
        await signedIn.holdKeys();
      } catch {
      }
      if (savedRecoveryCode) {
        try {
          await acknowledgeRecoveryCode(
            (path, options) => apiFetch(path, { ...options, accessToken: result.accessToken }),
            cleanId,
          );
        } catch {
        }
      }
      navigate(`/participant/${cleanId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'return_pending') {
        const eligibleAt = (err.body as { eligibleAt?: string } | null)?.eligibleAt;
        setError(t('participantLogin.errorReturnPending', { when: eligibleAt ? formatDateTime(new Date(eligibleAt)) : '' }));
      } else if (err instanceof ApiError && err.code === 'return_on_hold') {
        setError(t('participantLogin.errorReturnOnHold'));
      } else if (err instanceof ApiError) {
        setError(err.code === 'invalid_credentials' ? t('participantLogin.errorInvalidCredentials') : describeError(t, err, 'participantLogin.errorGeneric'));
      } else {
        setError(describeError(t, err, 'participantLogin.errorGeneric'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h1 className={`font-display text-xl font-semibold ${notice ? 'mb-1' : 'mb-4'}`}>{t('participantLogin.heading')}</h1>
      {notice && <p className="text-muted text-[13px] mb-4">{notice}</p>}
      {recoveryCode && (
        <RecoveryCodeCard
          code={recoveryCode}
          onAcknowledge={savedRecoveryCode ? undefined : () => setSavedRecoveryCode(true)}
        />
      )}
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">{error}</div>
      )}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <Field label={t('participantLogin.inviteCodeLabel')} htmlFor="participant-login-id">
          <TextInput
            id="participant-login-id"
            name="invite-code"
            autoComplete="off"
            className="font-mono"
            placeholder={t('participantLogin.inviteCodePlaceholder')}
            value={shownInitiativeId}
            onChange={(e) => setInitiativeId(e.target.value)}
            readOnly={initiativeIdLocked || Boolean(combined)}
            aria-readonly={initiativeIdLocked || Boolean(combined)}
          />
        </Field>
        <Field label={t('participantLogin.usernameLabel')} htmlFor="participant-login-username">
          <TextInput
            id="participant-login-username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            readOnly={usernameLocked}
            aria-readonly={usernameLocked}
          />
        </Field>
        {!combined && !usernameLocked && (
          <p className="text-muted text-[12.5px] -mt-3 mb-4">
            {t('participantLogin.managerHint')}{' '}
            <span className="font-mono text-text">{t('participantLogin.managerHintExample')}</span>
          </p>
        )}
        <Field label={t('participantLogin.passwordLabel')} htmlFor="participant-login-password">
          <TextInput
            id="participant-login-password"
            name="password"
            autoComplete="current-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? t('participantLogin.submitCtaBusy') : t('participantLogin.submitCta')}
          </Button>
          <Button variant="ghost" onClick={() => navigate('/')}>
            {t('participantLogin.backCta')}
          </Button>
        </div>
      </form>
      <RecoverOptions
        prompt={t('recoveryCode.forgot')}
        options={[
          { label: t('recoveryCode.forgotViaCode'), onClick: () => navigate('/participant/recover') },
          {
            label: t('recoveryCode.forgotViaContact'),
            onClick: () => navigate('/participant/recover?via=contact'),
            note: t('recoveryCode.forgotViaContactNote'),
          },
        ]}
      />
    </Card>
  );
}
