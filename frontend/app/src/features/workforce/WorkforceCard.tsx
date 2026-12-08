// The organizers' card on the Manage tab for the workforce estimate, which the app's counts are shown
// against.
import { useTranslation } from 'react-i18next';
import { Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { EditEstimatedUnitSize } from '../organizer/EditEstimatedUnitSize';

export function WorkforceCard({ initiativeId, estimatedUnitSize }: { initiativeId: string; estimatedUnitSize: number | null }) {
  const { t } = useTranslation();
  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-3">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('workforce.heading')}</h3>
          <p className="text-muted text-xs leading-snug">{t('workforce.body')}</p>
        </div>
        <NoteMark
          name="factory"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('factory')}
        />
      </div>
      <EditEstimatedUnitSize initiativeId={initiativeId} estimatedUnitSize={estimatedUnitSize} />
    </Card>
  );
}
