// The banner every member sees while posting is paused for the group, with a reference to quote when
// writing to the operators. It reads the same whatever caused the pause.
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import { CaseReference } from './CaseReference';

export function FrozenBanner({ pauseReference, onContact }: { pauseReference?: string | null; onContact: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="mb-4 bg-danger-bg border-2 border-red text-danger-fg rounded-md px-4 py-3">
      <div className="font-display font-semibold mb-1">{t('frozenBanner.heading')}</div>
      <p className="text-sm mb-2">{t('frozenBanner.body')}</p>
      {pauseReference && (
        <CaseReference
          label={t('frozenBanner.caseReference')}
          value={pauseReference}
          hint={t('frozenBanner.caseReferenceHint')}
        />
      )}
      <Button variant="ghost" onClick={onContact}>
        {t('frozenBanner.contactCta')}
      </Button>
    </div>
  );
}
