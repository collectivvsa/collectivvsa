// The recovery code card in a member's Settings: whether a code exists and was confirmed as saved, and a
// way to replace it. The code itself is never shown again.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { acknowledgeRecoveryCode } from '../../api/participants';
import { ApiError, describeError } from '../../api/client';
import { newCodeFromSettings, PASSWORD_INCORRECT, settingsCodeNeedsPassword } from '../../auth/memberRecovery';
import { RecoveryCodeCard } from '../../components/RecoveryCodeCard';
import type { ParticipantSelf } from '../../api/types';

export function RecoveryCodeSetting({ initiativeId, self }: { initiativeId: string; self: ParticipantSelf | undefined }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [fresh, setFresh] = useState<string | null>(null);

  const invalidateSelf = () => queryClient.invalidateQueries({ queryKey: ['participant-self'] });

  const needsPassword = useQuery({
    queryKey: ['recovery-code-needs-password', initiativeId],
    queryFn: () => settingsCodeNeedsPassword(authFetch, initiativeId),
    staleTime: Infinity,
  });
  const askPassword = needsPassword.data === true;
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  // A new code is made on this device. The password opens the member's key here, and only that key locked
  // under the new code, with values derived from both, is sent. The code is kept in this screen's memory
  // only.
  const regenerate = useMutation({
    mutationFn: () => newCodeFromSettings(authFetch, initiativeId, askPassword ? password : undefined),
    onSuccess: (code) => {
      setFresh(code);
      setPassword('');
      setError('');
      void invalidateSelf();
    },
    onError: (err) => {
      setError(
        err instanceof ApiError && err.code === PASSWORD_INCORRECT
          ? t('recoveryCode.regenerateErrorPassword')
          : describeError(t, err, 'participantLogin.errorGeneric'),
      );
    },
  });
  const regenerateReady = needsPassword.isSuccess;

  const acknowledge = useMutation({
    mutationFn: () => acknowledgeRecoveryCode(authFetch, initiativeId),
    onSuccess: () => {
      setFresh(null);
      void invalidateSelf();
    },
  });

  if (!self) return null;

  const status = !self.hasRecoveryCode
    ? self.notifyEmail
      ? t('recoveryCode.settingsMissingWithContact')
      : t('recoveryCode.settingsMissing')
    : self.recoveryCodeAcknowledged
      ? t('recoveryCode.settingsSaved')
      : t('recoveryCode.settingsUnsaved');
  const warn = !self.hasRecoveryCode || !self.recoveryCodeAcknowledged;

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-[15px] font-semibold mb-2">{t('recoveryCode.settingsHeading')}</div>
          {self.hasRecoveryCode && (
            <p className="mb-2 text-[13px] leading-relaxed text-muted">{t('recoveryCode.settingsPurpose')}</p>
          )}
          <p className={`text-[13px] leading-relaxed ${warn ? 'text-text' : 'text-muted'}`}>{status}</p>
        </div>
        <NoteMark
          name="lock"
          className="shrink-0"
          fill={warn ? 'var(--mark-gold)' : 'var(--mark-neutral)'}
          shadow="var(--mark-shadow)"
          {...cardMark('lock')}
        />
      </div>
      <div className="mb-3" />

      {fresh && (
        <RecoveryCodeCard
          code={fresh}
          onAcknowledge={() => acknowledge.mutate()}
          acknowledging={acknowledge.isPending}
        />
      )}

      {askPassword && !fresh && (
        <div className="mb-3">
          <label
            htmlFor="recovery-code-password"
            className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block"
          >
            {t('recoveryCode.regeneratePasswordLabel')}
          </label>
          <TextInput
            id="recovery-code-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p className="text-muted text-[11px] mt-2">{t('recoveryCode.regeneratePasswordNote')}</p>
        </div>
      )}
      {error && (
        <p role="alert" className="mb-3 text-[13px] leading-relaxed text-danger-fg">
          {error}
        </p>
      )}

      <div className="flex flex-wrap gap-3">
        <Button
          variant="secondary"
          onClick={() => regenerate.mutate()}
          disabled={regenerate.isPending || !regenerateReady || (askPassword && !password)}
        >
          {regenerate.isPending ? t('recoveryCode.regenerateBusy') : t('recoveryCode.regenerate')}
        </Button>
        {self.hasRecoveryCode && !self.recoveryCodeAcknowledged && !fresh && (
          <Button onClick={() => acknowledge.mutate()} disabled={acknowledge.isPending}>
            {t('recoveryCode.saved')}
          </Button>
        )}
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-muted">{t('recoveryCode.regenerateNote')}</p>
    </Card>
  );
}
