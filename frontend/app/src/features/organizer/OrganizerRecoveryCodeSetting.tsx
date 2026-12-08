// In the organizer's Settings: whether they have a recovery code, and making a new one, which is made in
// this browser and shown once.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { acknowledgeOrganizerRecoveryCode, getOrganizerRecoveryCodeState } from '../../api/initiatives';
import { ApiError, describeError } from '../../api/client';
import { newOrganizerCodeFromSettings, ORGANIZER_KEY_INCORRECT, organizerCodeNeedsKey } from '../../auth/organizerRecovery';
import { RecoveryCodeCard } from '../../components/RecoveryCodeCard';

export function OrganizerRecoveryCodeSetting({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [fresh, setFresh] = useState<string | null>(null);

  const stateQuery = useQuery({
    queryKey: ['organizer-recovery-code', initiativeId],
    queryFn: () => getOrganizerRecoveryCodeState(authFetch, initiativeId),
  });

  const needsKey = useQuery({
    queryKey: ['organizer-code-needs-key', initiativeId],
    queryFn: () => organizerCodeNeedsKey(authFetch, initiativeId),
    staleTime: Infinity,
  });
  const askKey = needsKey.data === true;
  const [organizerKey, setOrganizerKey] = useState('');
  const [error, setError] = useState('');

  // A new code needs the organizer key, which opens the organizer's private key here so it can be locked
  // under the new code. Neither is sent: only values derived from the key and the code, the code's
  // selector and the newly locked key.
  const regenerate = useMutation({
    mutationFn: () => newOrganizerCodeFromSettings(authFetch, initiativeId, askKey ? organizerKey.trim() : undefined),
    onSuccess: (code) => {
      setFresh(code);
      setOrganizerKey('');
      setError('');
      void queryClient.invalidateQueries({ queryKey: ['organizer-recovery-code', initiativeId] });
    },
    onError: (err) => {
      setError(
        err instanceof ApiError && (err.code === ORGANIZER_KEY_INCORRECT)
          ? t('organizerRecoveryCode.regenerateErrorKey')
          : describeError(t, err, 'organizerLogin.errorGeneric'),
      );
    },
  });
  const regenerateReady = needsKey.isSuccess;

  const hasCode = stateQuery.data?.hasRecoveryCode ?? true;
  const acknowledged = stateQuery.data?.acknowledged ?? true;

  // The new code is held only in this screen's memory and leaves the screen when the organizer says it is
  // saved, which is recorded on the server.
  const acknowledge = useMutation({
    mutationFn: () => acknowledgeOrganizerRecoveryCode(authFetch, initiativeId),
    onSuccess: () => {
      setFresh(null);
      void queryClient.invalidateQueries({ queryKey: ['organizer-recovery-code', initiativeId] });
    },
  });
  const noCode = stateQuery.isSuccess && !hasCode;
  const warn = noCode || fresh !== null || (hasCode && !acknowledged);

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-[15px] font-semibold mb-2">{t('organizerRecoveryCode.heading')}</div>
          <p className="mb-2 text-[13px] leading-relaxed text-muted">{t('organizerRecoveryCode.purpose')}</p>
          <p className={`text-[13px] leading-relaxed ${warn ? 'text-text' : 'text-muted'}`}>
            {noCode ? t('organizerRecoveryCode.missing') : t('organizerRecoveryCode.present')}
          </p>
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
          variant="organizer"
          onAcknowledge={() => acknowledge.mutate()}
          acknowledging={acknowledge.isPending}
        />
      )}

      {askKey && !fresh && (
        <div className="mb-3">
          <label
            htmlFor="organizer-recovery-code-key"
            className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block"
          >
            {t('organizerNotify.keyLabel')}
          </label>
          <TextInput
            id="organizer-recovery-code-key"
            type="password"
            autoComplete="current-password"
            value={organizerKey}
            onChange={(e) => setOrganizerKey(e.target.value)}
          />
          <p className="text-muted text-[11px] mt-2">{t('organizerRecoveryCode.regenerateKeyNote')}</p>
        </div>
      )}
      {error && (
        <p role="alert" className="mb-3 text-[13px] leading-relaxed text-danger-fg">
          {error}
        </p>
      )}
      <Button
        variant="secondary"
        onClick={() => regenerate.mutate()}
        disabled={regenerate.isPending || !regenerateReady || (askKey && !organizerKey.trim())}
      >
        {regenerate.isPending ? t('organizerRecoveryCode.regenerateBusy') : t('organizerRecoveryCode.regenerate')}
      </Button>
      <p className="mt-2 text-[12px] leading-relaxed text-muted">{t('organizerRecoveryCode.regenerateNote')}</p>
    </Card>
  );
}
