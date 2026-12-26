// The operator console's sign-in form: username, password and a fresh TOTP code, sent to the server
// together. On success the access token goes into the in-memory session.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card, Field, TextInput } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import { adminLogin } from '../api/admin';
import { useAdminAuth } from './AdminAuthContext';
import { LanguageToggle } from '../components/LanguageToggle';
import { ThemeToggle } from '../components/ThemeToggle';

export function AdminLogin() {
  const { t } = useTranslation();
  const { login, replaced } = useAdminAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit() {
    setError('');
    if (!username.trim() || !password || !totp.trim()) {
      setError(t('admin.login.errorMissing'));
      return;
    }
    setBusy(true);
    try {
      const res = await adminLogin({ username: username.trim(), password, totp: totp.trim() });
      login(res.accessToken);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.code === 'too_many_requests' ? t('admin.login.errorRateLimited') : t('admin.login.errorInvalid'));
      } else {
        setError(describeError(t, err, 'admin.login.errorInvalid'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="max-w-md mx-auto mt-12">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div className="font-display text-xl font-semibold">{t('admin.login.heading')}</div>
        <div className="flex items-center gap-3">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </div>
      <p className="text-muted text-[13px] mb-4">{t('admin.login.subheading')}</p>
      {replaced && !error && (
        <div role="status" className="bg-note-bg border border-note-fg/30 text-note-fg rounded-md px-4 py-3 mb-5 text-sm">
          {t(replaced === 'authenticator' ? 'admin.credentials.savedAuthenticator' : 'admin.credentials.savedPassword')}
        </div>
      )}
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
          {error}
        </div>
      )}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
      <Field label={t('admin.login.usernameLabel')} htmlFor="admin-username">
        <TextInput
          id="admin-username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
        />
      </Field>
      <Field label={t('admin.login.passwordLabel')} htmlFor="admin-password">
        <TextInput
          id="admin-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
      </Field>
      <Field label={t('admin.login.totpLabel')} htmlFor="admin-totp">
        <TextInput
          id="admin-totp"
          className="font-mono"
          inputMode="numeric"
          placeholder="123456"
          value={totp}
          onChange={(e) => setTotp(e.target.value)}
          autoComplete="one-time-code"
        />
      </Field>
      <Button type="submit" disabled={busy}>
        {busy ? t('admin.login.submitBusy') : t('admin.login.submit')}
      </Button>
      </form>
    </Card>
  );
}
