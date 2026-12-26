// The banner a member sees when their posting is paused, saying whether the organizers or the operators
// paused it, never which person. A pause by the operators offers the Contact tab and a case reference. One by
// the organizers alone does not.
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui/Button';
import type { MuteState } from '../../api/types';
import { CaseReference } from './CaseReference';

export function MutedBanner({ mute, onContact }: { mute?: MuteState; onContact: () => void }) {
  const { t } = useTranslation();
  const byGroup = mute?.byGroup === true;
  const byTeam = mute?.byTeam === true;
  const kind = byGroup && byTeam ? 'byBoth' : byGroup ? 'byGroup' : byTeam ? 'byTeam' : null;
  const offerContact = byTeam || kind === null;
  return (
    <div role="alert" className="mb-4 bg-danger-bg border-2 border-red text-danger-fg rounded-md px-4 py-3">
      <div className="font-display font-semibold mb-1">{t('mutedBanner.heading')}</div>
      {kind && <p className="text-sm mb-2">{t(`mutedBanner.${kind}`)}</p>}
      {byTeam && mute?.teamCaseRef && (
        <CaseReference
          label={t('mutedBanner.caseReference')}
          value={mute.teamCaseRef}
          hint={t('mutedBanner.caseReferenceHint')}
        />
      )}
      <p className="text-sm mb-2">{t('mutedBanner.body')}</p>
      {offerContact && (
        <Button variant="ghost" onClick={onContact}>
          {t('mutedBanner.contactCta')}
        </Button>
      )}
    </div>
  );
}
