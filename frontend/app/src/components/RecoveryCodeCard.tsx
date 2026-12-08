// Shows a member's or the organizer's recovery code once, with a copy button and, where the screen offers
// it, a button to confirm it was saved.
import { useTranslation } from 'react-i18next';
import { Button, CopyRow } from './ui';

export function RecoveryCodeCard({
  code,
  onAcknowledge,
  acknowledging = false,
  variant = 'member',
}: {
  code: string;
  onAcknowledge?: () => void;
  acknowledging?: boolean;
  variant?: 'member' | 'organizer';
}) {
  const { t } = useTranslation();
  const copy =
    variant === 'organizer'
      ? {
          heading: t('recoveryCode.heading'),
          body: t('organizerRecoveryCode.purpose'),
          warning: t('organizerRecoveryCode.newCodeNote'),
        }
      : {
          heading: t('recoveryCode.heading'),
          body: t('recoveryCode.body'),
          warning: t('recoveryCode.warning'),
        };

  return (
    <div
      role="note"
      className="mb-4 rounded-md border border-gold/40 bg-note-bg px-4 py-3 text-note-fg"
    >
      <div className="mb-2 font-display text-[15px] font-semibold">{copy.heading}</div>
      <p className="mb-3 text-[13px] leading-relaxed">{copy.body}</p>
      <div className="mb-3">
        <CopyRow value={code} />
      </div>
      <p className="text-[12px] leading-relaxed text-muted">{copy.warning}</p>
      {onAcknowledge && (
        <div className="mt-3">
          <Button onClick={onAcknowledge} disabled={acknowledging}>
            {t('recoveryCode.saved')}
          </Button>
        </div>
      )}
    </div>
  );
}
