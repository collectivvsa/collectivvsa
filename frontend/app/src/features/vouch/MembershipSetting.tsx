// The membership card in a member's Settings: whether their seat is vouched or verified, or that a token
// waiting on this device will attach. It offers the vouch scanner, or verifying with the work account.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { Mark } from '../../components/marks';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import type { InitiativeSummary, ParticipantSelf } from '../../api/types';
import type { StoredVouch } from './tokenStore';
import { VouchScanner } from './VouchScanner';
import { VerifyMembership } from './VerifyMembership';

export function MembershipSetting({
  initiativeId,
  initiative,
  self,
  waiting,
}: {
  initiativeId: string;
  initiative: Pick<InitiativeSummary, 'verificationMethod' | 'codeIsEnough' | 'domain'>;
  self: ParticipantSelf | undefined;
  waiting: readonly StoredVouch[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!self) return null;
  const method = initiative.verificationMethod;
  const inPerson = method === 'in_person';
  const confirmed = self.confirmed !== false;
  // Shown in a group without work-account verification, and in an account group while it takes the code
  // alone or while this seat is still unconfirmed.
  if (!inPerson && !initiative.codeIsEnough && confirmed) return null;
  const name = methodName(t, method);

  let body: string;
  if (inPerson) {
    body = confirmed ? t('membership.inPersonDone') : waiting.length > 0 ? t('membership.pendingVouch') : t('membership.inPersonNone');
  } else {
    body = confirmed
      ? t('membership.verifiedDone', { method: name })
      : waiting.length > 0
        ? t('membership.pendingVerify')
        : t('membership.verifiedNone', { method: name });
  }
  const canAct = !confirmed && waiting.length === 0;

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-[15px] font-semibold mb-2">{t('membership.heading')}</div>
          <p role="status" className="text-[13px] leading-relaxed text-muted">{body}</p>
          {canAct && inPerson && (
            <Button className="mt-3" onClick={() => setOpen(true)}>
              <Mark name="qr" className="h-10 w-auto shrink-0" fill="var(--mark-paper)" ink="var(--color-on-gold)" shadow="var(--color-on-gold)" />{' '}
              {t('membership.scanCta')}
            </Button>
          )}
          {canAct && !inPerson && (
            <Button className="mt-3" onClick={() => setOpen(true)}>
              {t('membership.verifiedCta', { method: name })}
            </Button>
          )}
        </div>
        <NoteMark
          name="userCheckHat"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          tertiaryFill={confirmed ? 'var(--color-green)' : 'var(--mark-recessed)'}
          quaternaryFill="var(--color-surface)"
          shadow="var(--mark-shadow)"
          {...cardMark('userCheckHat')}
        />
      </div>
      {open && inPerson && <VouchScanner initiativeId={initiativeId} onClose={() => setOpen(false)} />}
      {open && !inPerson && (
        <VerifyMembership initiativeId={initiativeId} method={method} methodName={name} domain={initiative.domain} onClose={() => setOpen(false)} />
      )}
    </Card>
  );
}

function methodName(t: (key: string) => string, method: InitiativeSummary['verificationMethod']): string {
  if (method === 'sso_google') return 'Google';
  if (method === 'sso_microsoft') return 'Microsoft';
  return t('membership.methodEmail');
}
