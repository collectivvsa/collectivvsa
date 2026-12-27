// The organizer sign-in: invite code and organizer key. The key stays in this browser, and only a sign-in
// value derived from it is sent.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Card, Field, TextInput } from '../components/ui';
import { RecoverOptions } from '../components/RecoverOptions';
import { useAuth } from '../auth/AuthContext';
import { ApiError, describeError } from '../api/client';
import { signInOrganizer } from '../auth/organizerSignIn';
import { signInCode } from '../auth/signInIdentifier';
import { OrganizerReturnFlow } from '../features/organizer/OrganizerReturnFlow';

interface OrganizerLoginLocationState {
  initiativeId?: string;
  prefillCode?: string;
}

export default function OrganizerLogin() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { login } = useAuth();

  const handoff = (location.state as OrganizerLoginLocationState | null) ?? {};
  const initiativeIdLocked = Boolean(handoff.initiativeId);

  const [initiativeId, setInitiativeId] = useState(handoff.initiativeId ?? handoff.prefillCode ?? '');
  const [organizerKey, setOrganizerKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [replaced, setReplaced] = useState<{ initiativeId: string; organizerKey: string; memberLogin: boolean } | null>(null);

  // After sign-in, the organizer's private key is opened with the organizer key and held. A key retired
  // when the organizer seat moved to someone else instead opens the request to rejoin as a member, with
  // the key kept in this page's memory.
  async function submit() {
    setError('');
    const cleanId = signInCode(initiativeId);
    const cleanKey = organizerKey.trim();
    if (!cleanId || !cleanKey) {
      setError(t('organizerLogin.errorMissingFields'));
      return;
    }

    setBusy(true);
    try {
      const signedIn = await signInOrganizer({ initiativeId: cleanId, organizerKey: cleanKey });
      const result = signedIn.result;
      login({ role: 'organizer', initiativeId: cleanId, accessToken: result.accessToken });
      try {
        await signedIn.holdKeys();
      } catch {
      }
      navigate(`/organizer/${cleanId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'organizer_replaced') {
        const memberLogin = (err.body as { memberLogin?: boolean } | null)?.memberLogin === true;
        setReplaced({ initiativeId: cleanId, organizerKey: cleanKey, memberLogin });
      } else if (err instanceof ApiError) {
        setError(err.code === 'invalid_credentials' || err.code === 'organizer_key_incorrect' ? t('organizerLogin.errorInvalidCredentials') : describeError(t, err, 'organizerLogin.errorGeneric'));
      } else {
        setError(describeError(t, err, 'organizerLogin.errorGeneric'));
      }
    } finally {
      setBusy(false);
    }
  }

  if (replaced) {
    return (
      <Card>
        <OrganizerReturnFlow
          initiativeId={replaced.initiativeId}
          organizerKey={replaced.organizerKey}
          memberLogin={replaced.memberLogin}
          onBack={() => {
            setReplaced(null);
            setOrganizerKey('');
          }}
        />
      </Card>
    );
  }

  return (
    <Card>
      <h1 className="font-display text-xl font-semibold mb-5">{t('organizerLogin.heading')}</h1>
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
        <Field label={t('organizerLogin.inviteCodeLabel')} htmlFor="organizer-login-id">
          <TextInput
            id="organizer-login-id"
            name="username"
            autoComplete="username"
            className="font-mono"
            placeholder={t('organizerLogin.inviteCodePlaceholder')}
            value={initiativeId}
            onChange={(e) => setInitiativeId(e.target.value)}
            readOnly={initiativeIdLocked}
            aria-readonly={initiativeIdLocked}
          />
        </Field>
        <Field label={t('organizerLogin.organizerKeyLabel')} htmlFor="organizer-login-key">
          <TextInput
            id="organizer-login-key"
            name="password"
            autoComplete="current-password"
            className="font-mono"
            type="password"
            value={organizerKey}
            onChange={(e) => setOrganizerKey(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? t('organizerLogin.submitCtaBusy') : t('organizerLogin.submitCta')}
          </Button>
          <Button variant="ghost" onClick={() => navigate('/')}>
            {t('organizerLogin.backCta')}
          </Button>
        </div>
      </form>
      <RecoverOptions
        prompt={t('organizerLogin.forgot')}
        options={[
          { label: t('organizerLogin.forgotViaCode'), onClick: () => navigate('/organizer/recover') },
          {
            label: t('organizerLogin.forgotViaContact'),
            onClick: () => navigate('/organizer/recover?via=contact'),
            note: t('recoveryCode.forgotViaContactNote'),
          },
        ]}
      />
    </Card>
  );
}
