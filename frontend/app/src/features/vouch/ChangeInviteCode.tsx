// The invite code on the main organizer's Joining card, and changing it when it has leaked: a question first,
// then the new code. The old code stops letting anyone join, and members stay and sign in as before.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, CopyRow, Dialog } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { formatInviteCode } from '../../auth/signInIdentifier';
import { ApiError, describeError } from '../../api/client';
import type { JoinQrResult } from '../../api/initiatives';
import { changeInviteCode } from '../../api/vouch';
import type { InitiativeSummary } from '../../api/types';
import { useInviteCode } from '../organizer/useJoinQr';

export function ChangeInviteCode({ initiativeId, changed, windingDown }: { initiativeId: string; changed: boolean; windingDown: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const code = useInviteCode(initiativeId, changed);
  const [open, setOpen] = useState(false);

  const change = useMutation({
    mutationFn: () => changeInviteCode(authFetch, initiativeId),
    onSuccess: ({ inviteEnding }) => {
      queryClient.setQueryData<JoinQrResult>(['join-qr', initiativeId], (old) => (old ? { ...old, inviteEnding } : old));
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) => (old ? { ...old, inviteCodeChanged: true } : old));
      void queryClient.invalidateQueries({ queryKey: ['join-qr', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
    },
  });
  const made = change.data ? formatInviteCode(initiativeId, change.data.inviteEnding) : null;
  const limited = change.error instanceof ApiError && change.error.code === 'invite_code_change_limit';

  const close = () => setOpen(false);

  return (
    <div className="mt-5 pt-4 border-t border-border/40">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <p className="text-[13px]">
          {t('flyer.codeLabel')} <span className="font-mono text-[15px] font-semibold">{code ?? '…'}</span>
        </p>
        <Button
          variant="secondary"
          disabled={windingDown}
          onClick={() => {
            change.reset();
            setOpen(true);
          }}
        >
          {t('organizerManage.joining.changeCta')}
        </Button>
      </div>
      <p className="text-muted text-[12px] leading-snug mt-2">{t('organizerManage.joining.changeHint')}</p>

      <Dialog open={open} onClose={close}>
        {made ? (
          <>
            <div className="font-display text-base font-semibold mb-2">{t('organizerManage.joining.changedTitle')}</div>
            <CopyRow value={made} />
            <p className="text-[13px] leading-relaxed mt-3 mb-2">{t('organizerManage.joining.changedBody')}</p>
            <p className="text-muted text-[13px] leading-relaxed">{t('organizerManage.joining.changedPosted')}</p>
            <div className="mt-4">
              <Button onClick={close}>{t('inviteWords.restartedDone')}</Button>
            </div>
          </>
        ) : (
          <>
            <div className="font-display text-base font-semibold mb-2">{t('organizerManage.joining.changeTitle')}</div>
            <p className="text-[13px] leading-relaxed mb-2">{t('organizerManage.joining.changeBody')}</p>
            <p className="text-[13px] leading-relaxed mb-2">{t('organizerManage.joining.changeWho')}</p>
            {change.error && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mt-3 text-sm">
                {limited ? t('organizerManage.joining.changeLimit') : describeError(t, change.error, 'coOrganizer.errorGeneric')}
              </div>
            )}
            <div className="flex flex-wrap gap-3 mt-4">
              <Button disabled={change.isPending || limited} onClick={() => change.mutate()}>
                {change.isPending ? t('organizerManage.joining.changeBusy') : t('organizerManage.joining.changeConfirmCta')}
              </Button>
              <Button variant="ghost" onClick={close} autoFocus>
                {t('common.cancel')}
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}
