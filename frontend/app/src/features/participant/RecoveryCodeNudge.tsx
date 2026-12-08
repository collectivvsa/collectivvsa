// A dashboard card for a member with no notification email whose recovery code is missing or not confirmed
// as saved, since a forgotten password then has no way back. Confirming records only that it was saved.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { acknowledgeRecoveryCode } from '../../api/participants';
import type { ParticipantSelf } from '../../api/types';

export function RecoveryCodeNudge({
  initiativeId,
  self,
  onOpenSettings,
}: {
  initiativeId: string;
  self: ParticipantSelf | undefined;
  onOpenSettings: () => void;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const acknowledge = useMutation({
    mutationFn: () => acknowledgeRecoveryCode(authFetch, initiativeId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['participant-self'] }),
  });
  if (!self || !wouldLoseAccess(self)) return null;
  const missing = !self.hasRecoveryCode;
  return (
    <Card className="mb-4" role="status" data-testid="recovery-code-nudge">
      <div className="font-display text-[15px] font-semibold mb-2">
        {t(missing ? 'recoveryCode.settingsHeading' : 'recoveryCodeNudge.unsavedHeading')}
      </div>
      <p className="mb-3 text-[13px] leading-relaxed text-muted">
        {t(missing ? 'recoveryCode.settingsMissing' : 'recoveryCodeNudge.unsavedBody')}
      </p>
      <div className="flex flex-wrap gap-2">
        {!missing && (
          <Button onClick={() => acknowledge.mutate()} disabled={acknowledge.isPending}>
            {t('recoveryCode.saved')}
          </Button>
        )}
        <Button variant="secondary" onClick={onOpenSettings}>{t('recoveryCodeNudge.openSettings')}</Button>
      </div>
    </Card>
  );
}

export function wouldLoseAccess(self: Pick<ParticipantSelf, 'notifyEmail' | 'hasRecoveryCode' | 'recoveryCodeAcknowledged'>): boolean {
  return !self.notifyEmail && (!self.hasRecoveryCode || !self.recoveryCodeAcknowledged);
}
