// Shows the member their sign-in ID, the invite code and username together, to copy into a password
// manager. Nothing is stored on the device.
import { useTranslation } from 'react-i18next';
import { Card, CopyRow } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { signInIdentifier } from '../../auth/signInIdentifier';
import type { ParticipantSelf } from '../../api/types';
import { useMyName } from '../e2ee/useMyName';

export function SignInSetting({
  initiativeId,
  self,
}: {
  initiativeId: string;
  self: ParticipantSelf | undefined;
}) {
  const { t } = useTranslation();
  const username = useMyName(self, initiativeId);
  if (!username) return null;

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-[15px] font-semibold mb-2">{t('signInSetting.heading')}</div>
          <p className="text-muted text-[13px]">{t('signInSetting.intro')}</p>
        </div>
        <NoteMark
          name="safe"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--mark-recessed)"
          tertiaryFill="var(--mark-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('safe')}
        />
      </div>

      <div className="mt-3">
        <div className="text-[12.5px] font-semibold">{t('signInSetting.idLabel')}</div>
        <p className="text-muted text-[12.5px]">{t('signInSetting.idNote')}</p>
        <CopyRow value={signInIdentifier(initiativeId, username)} />
      </div>
    </Card>
  );
}
