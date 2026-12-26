// Where a console account chooses its own password and authenticator secret. The QR code is drawn on this device from
// a secret the server made, and nothing typed here is kept once it is sent.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, CopyRow, Field, TextInput } from '../components/ui';
import { ApiError } from '../api/client';
import { saveCredentials, startAuthenticator } from '../api/admin';
import { qrDataUrl } from '../lib/qrImage';
import { useAdminAuth } from './AdminAuthContext';
import { ConsoleHeader } from './ConsoleHeader';

export const CONSOLE_PASSWORD_MIN = 12;
const NEW_SECRET = ['admin', 'new-authenticator'] as const;

const ERRORS: Record<string, string> = {
  own_credentials_incomplete: 'admin.credentials.errorMissing',
  password_too_short: 'admin.credentials.errorShort',
  password_unchanged: 'admin.credentials.errorSame',
  new_code_invalid: 'admin.credentials.errorNewCode',
  authenticator_expired: 'admin.credentials.errorExpired',
  too_many_requests: 'admin.login.errorRateLimited',
};

export function CredentialsForm({
  first,
  password,
  authenticator,
  onCancel,
}: {
  first: boolean;
  password: boolean;
  authenticator: boolean;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const { adminFetch, credentialsReplaced } = useAdminAuth();
  const queryClient = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState('');
  const [currentCode, setCurrentCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [newCode, setNewCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const secret = useQuery({
    queryKey: NEW_SECRET,
    queryFn: () => startAuthenticator(adminFetch),
    enabled: authenticator,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  async function save() {
    setError('');
    const missing = !currentPassword || (!first && !currentCode.trim()) || (password && (!newPassword || !repeat)) || (authenticator && !newCode.trim());
    if (missing) return setError(t('admin.credentials.errorMissing'));
    if (password && newPassword.length < CONSOLE_PASSWORD_MIN) return setError(t('admin.credentials.errorShort', { min: CONSOLE_PASSWORD_MIN }));
    if (password && newPassword !== repeat) return setError(t('admin.credentials.errorMismatch'));
    const digits = (code: string) => code.replace(/\s+/g, '');
    if ((!first && !/^\d{6}$/.test(digits(currentCode))) || (authenticator && !/^\d{6}$/.test(digits(newCode)))) {
      return setError(t('admin.credentials.errorSixDigits'));
    }
    setBusy(true);
    try {
      await saveCredentials(adminFetch, {
        currentPassword,
        ...(first ? {} : { currentCode: digits(currentCode) }),
        ...(password ? { newPassword } : {}),
        ...(authenticator ? { newCode: digits(newCode) } : {}),
      });
      credentialsReplaced(authenticator);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      if (code === 'authenticator_expired') {
        setNewCode('');
        void queryClient.invalidateQueries({ queryKey: NEW_SECRET });
      }
      if (code === 'current_credentials_invalid') setError(t(first ? 'admin.credentials.errorGiven' : 'admin.credentials.errorCurrent'));
      else setError(t(ERRORS[code] ?? 'admin.credentials.error', { min: CONSOLE_PASSWORD_MIN }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void save();
      }}
    >
      <Field label={t(first ? 'admin.credentials.givenPasswordLabel' : 'admin.credentials.currentPasswordLabel')} htmlFor="credentials-current">
        <TextInput
          id="credentials-current"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
      </Field>
      {!first && (
        <Field label={t('admin.credentials.currentCodeLabel')} htmlFor="credentials-current-code">
          <TextInput
            id="credentials-current-code"
            className="font-mono"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={currentCode}
            onChange={(e) => setCurrentCode(e.target.value)}
          />
        </Field>
      )}
      {password && (
        <>
          <Field label={t('admin.credentials.newPasswordLabel')} htmlFor="credentials-new">
            <TextInput
              id="credentials-new"
              type="password"
              autoComplete="new-password"
              aria-describedby="credentials-new-hint"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </Field>
          <p id="credentials-new-hint" className="text-muted text-[13px] -mt-2.5 mb-4">
            {t('admin.credentials.newPasswordHint', { min: CONSOLE_PASSWORD_MIN })}
          </p>
          <Field label={t('admin.credentials.repeatLabel')} htmlFor="credentials-repeat">
            <TextInput id="credentials-repeat" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
          </Field>
        </>
      )}
      {authenticator && (
        <div className="mb-4">
          <h3 className="font-display text-base font-semibold mb-1">{t('admin.credentials.scanHeading')}</h3>
          <p className="text-muted text-[13px] mb-3">{t('admin.credentials.scanIntro')}</p>
          {secret.isError && (
            <div role="alert" className="text-danger-fg text-sm mb-3">
              {t('admin.credentials.scanError')}{' '}
              <button type="button" className="underline bg-transparent border-0 p-0 cursor-pointer" onClick={() => void secret.refetch()}>
                {t('admin.credentials.scanRetry')}
              </button>
            </div>
          )}
          {secret.data && (
            <div className="flex flex-wrap items-start gap-4 mb-4">
              <img
                src={qrDataUrl(secret.data.otpauthUrl)}
                alt={t('admin.credentials.scanAlt')}
                width={180}
                height={180}
                className="box-content p-3 border-2 border-border rounded-md bg-white shrink-0"
                style={{ imageRendering: 'pixelated' }}
              />
              <div className="min-w-0 flex-1 basis-[180px] text-[13px]">
                <a href={secret.data.otpauthUrl} className="underline text-text">
                  {t('admin.credentials.openInApp')}
                </a>
                <p className="text-muted mt-3 mb-1">{t('admin.credentials.keyLabel')}</p>
                <CopyRow value={secret.data.secret} />
              </div>
            </div>
          )}
          <Field label={t('admin.credentials.newCodeLabel')} htmlFor="credentials-new-code">
            <TextInput
              id="credentials-new-code"
              className="font-mono"
              inputMode="numeric"
              autoComplete="off"
              value={newCode}
              onChange={(e) => setNewCode(e.target.value)}
            />
          </Field>
        </div>
      )}
      <p className="text-muted text-[13px] mb-4">{t('admin.credentials.afterNote')}</p>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">
          {error}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || (authenticator && !secret.data)}>
          {busy ? t('admin.credentials.saving') : t('admin.credentials.save')}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            {t('admin.credentials.cancel')}
          </Button>
        )}
      </div>
    </form>
  );
}

// The only screen an account sees until its temporary password and authenticator secret are replaced. The server
// refuses it everything else until then.
export function OwnCredentialsFirst() {
  const { t } = useTranslation();
  return (
    <div className="max-w-xl mx-auto">
      <ConsoleHeader title={t('admin.credentials.firstHeading')} />
      <Card>
        <p className="text-sm mb-5">{t('admin.credentials.firstIntro')}</p>
        <CredentialsForm first password authenticator />
      </Card>
    </div>
  );
}

// The same in Settings, for either one.
export function CredentialsCard() {
  const { t } = useTranslation();
  const [changing, setChanging] = useState<'password' | 'authenticator' | null>(null);
  return (
    <Card>
      <h2 className="font-display text-lg font-semibold mb-1">{t('admin.credentials.settingsHeading')}</h2>
      <p className="text-muted text-[13px] mb-3">{t('admin.credentials.settingsIntro')}</p>
      {changing === null ? (
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setChanging('password')}>
            {t('admin.credentials.changePassword')}
          </Button>
          <Button variant="secondary" onClick={() => setChanging('authenticator')}>
            {t('admin.credentials.changeAuthenticator')}
          </Button>
        </div>
      ) : (
        <CredentialsForm
          key={changing}
          first={false}
          password={changing === 'password'}
          authenticator={changing === 'authenticator'}
          onCancel={() => setChanging(null)}
        />
      )}
    </Card>
  );
}
