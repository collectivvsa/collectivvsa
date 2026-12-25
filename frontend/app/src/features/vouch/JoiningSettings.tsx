// The joining card on the main organizer's Manage tab: let people join with the code alone, pause
// code-only joins, let only confirmed members post, and change the invite code.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Dialog } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { ChangeInviteCode } from './ChangeInviteCode';
import { setJoiningSettings, type JoiningSettings as Settings } from '../../api/vouch';
import type { InitiativeSummary } from '../../api/types';

type Patch = Partial<Settings>;

export function JoiningSettings({
  initiativeId,
  initiative,
  windingDown,
}: {
  initiativeId: string;
  initiative: InitiativeSummary;
  windingDown: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [confirmingOpen, setConfirmingOpen] = useState(false);

  const inPerson = initiative.verificationMethod === 'in_person';
  const codeIsEnough = initiative.codeIsEnough === true;
  const paused = initiative.codeJoinPaused === true;
  const postingLimited = initiative.postingConfirmedOnly === true;

  const save = useMutation({
    mutationFn: (patch: Patch) => setJoiningSettings(authFetch, initiativeId, patch),
    onSuccess: (settings) => {
      queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) => (old ? { ...old, ...settings } : old));
      void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
    },
  });

  const showSwitch = !inPerson;
  const codeJoins = inPerson || codeIsEnough;

  // Turning on the code alone asks for confirmation first. While a policy acceptance is owed, a switch can
  // move only toward stopping, and the server checks the same.
  const toggle = (id: string, label: string, hint: string, checked: boolean, locked: boolean, onChange: (next: boolean) => void) => (
    <div className="mb-3">
      <label htmlFor={id} className={`flex items-start gap-2 text-[13px] ${locked ? 'text-muted' : 'text-text cursor-pointer'}`}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={save.isPending || locked}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 accent-gold"
        />
        <span>{label}</span>
      </label>
      <p className="text-muted text-[12px] leading-snug mt-1 ml-6">{hint}</p>
    </div>
  );

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4">
        <div>
          <h3 className="font-display text-base font-semibold mb-3">{t('organizerManage.joining.heading')}</h3>
          {save.error && !confirmingOpen && (
            <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
              {describeError(t, save.error, 'coOrganizer.errorGeneric')}
            </div>
          )}
          {showSwitch &&
            toggle(
              'joining-code-is-enough',
              t('organizerManage.joining.codeIsEnoughLabel'),
              t('organizerManage.joining.codeIsEnoughHint'),
              codeIsEnough,
              windingDown && !codeIsEnough,
              (next) => {
                if (!next) {
                  save.mutate({ codeIsEnough: false });
                  return;
                }
                save.reset();
                setConfirmingOpen(true);
              },
            )}
          {codeJoins &&
            toggle(
              'joining-pause',
              t('organizerManage.joining.pauseLabel'),
              t('organizerManage.joining.pauseHint'),
              paused,
              windingDown && paused,
              (next) => save.mutate({ codeJoinPaused: next }),
            )}
          {codeJoins &&
            toggle(
              'joining-posting',
              t(inPerson ? 'organizerManage.joining.postingInPersonLabel' : 'organizerManage.joining.postingVerifiedLabel'),
              t(inPerson ? 'organizerManage.joining.postingInPersonHint' : 'organizerManage.joining.postingVerifiedHint'),
              postingLimited,
              windingDown && postingLimited,
              (next) => save.mutate({ postingConfirmedOnly: next }),
            )}
        </div>
        <NoteMark
          name="doorEnter"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--mark-pale)"
          tertiaryFill="var(--mark-recessed)"
          quaternaryFill="var(--color-green)"
          shadow="var(--mark-shadow)"
          {...cardMark('doorEnter')}
        />
      </div>
      <ChangeInviteCode initiativeId={initiativeId} changed={initiative.inviteCodeChanged === true} windingDown={windingDown} />

      <Dialog open={confirmingOpen} onClose={() => setConfirmingOpen(false)}>
        <div className="font-display text-base font-semibold mb-2">{t('organizerManage.joining.confirmTitle')}</div>
        <p className="text-[13px] leading-relaxed mb-2">{t('organizerManage.joining.confirmBody')}</p>
        {initiative.verificationMethod === 'email_code' && (
          <p className="text-[13px] leading-relaxed mb-2">{t('organizerManage.joining.confirmBlocklist')}</p>
        )}
        {save.error && (
          <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mt-3 text-sm">
            {describeError(t, save.error, 'coOrganizer.errorGeneric')}
          </div>
        )}
        <div className="flex flex-wrap gap-3 mt-4">
          <Button
            disabled={save.isPending}
            onClick={() => save.mutate({ codeIsEnough: true }, { onSuccess: () => setConfirmingOpen(false) })}
          >
            {t('organizerManage.joining.confirmCta')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirmingOpen(false)} autoFocus>
            {t('common.cancel')}
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
