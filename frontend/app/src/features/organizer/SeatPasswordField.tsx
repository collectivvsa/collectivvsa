// The password box for taking the organizer seat. The member's own key is opened with this password in the
// browser and locked under the new organizer key made there, so it comes with them into the seat.
import { useTranslation } from 'react-i18next';
import { TextInput } from '../../components/ui';

export function SeatPasswordField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="mb-3">
      <label htmlFor={id} className="font-body text-muted text-xs tracking-[0.4px] uppercase mb-2 block">
        {t('recoveryCode.regeneratePasswordLabel')}
      </label>
      <TextInput id={id} type="password" autoComplete="current-password" value={value} onChange={(e) => onChange(e.target.value)} />
      <p className="text-muted text-[11px] mt-2">{t('handoverOffer.passwordNote')}</p>
    </div>
  );
}
