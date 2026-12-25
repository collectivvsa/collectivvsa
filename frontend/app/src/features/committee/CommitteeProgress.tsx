// The union drive gauge on both dashboards: the pledge count against the estimated workforce, never who
// pledged. In a group that takes code-only joins it counts only confirmed pledges.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PledgeMeter } from './PledgeMeter';
import { SignInClipboard } from './SignInClipboard';
import { ClipboardCard } from './ClipboardCard';
import { committeeState } from './constants';
import { useActiveTheme } from '../../themes/store';
import { useStackFold } from '../eventStack/eventStack';
import { FoldedCard } from '../eventStack/FoldedCard';

// What the gauge counts: every pledge, or only the confirmed ones. A confirmed count the server withholds,
// under five, is not shown.
export function countedPledges(allPledges: number, confirmedOnly?: { confirmed: number | null }): { value: number; withheld: boolean } {
  return {
    value: confirmedOnly ? (confirmedOnly.confirmed ?? 0) : allPledges,
    withheld: confirmedOnly !== undefined && confirmedOnly.confirmed === null,
  };
}

export function CommitteeProgress({
  pledgeCount: allPledges,
  estimatedUnitSize,
  variant = 'full',
  children,
  confirmedOnly,
  clock,
}: {
  pledgeCount: number;
  estimatedUnitSize: number | null;
  variant?: 'banner' | 'full';
  children?: ReactNode;
  clock?: ReactNode;
  confirmedOnly?: { confirmed: number | null; note: string };
}) {
  const { t } = useTranslation();
  const { illustrationOverhang } = useActiveTheme();
  const fold = useStackFold();
  const wide = (classes: string) => (illustrationOverhang ? classes : '');
  const { value: pledgeCount, withheld: hideCount } = countedPledges(allPledges, confirmedOnly);
  const state = committeeState(pledgeCount, estimatedUnitSize);
  const measured = estimatedUnitSize != null && estimatedUnitSize > 0;

  const countLine = measured && !hideCount ? (
    <span className="text-[13px] text-muted" role="status">
      {t('committee.progressLabel', { count: pledgeCount, size: estimatedUnitSize })}
    </span>
  ) : null;
  const clockItem = clock ? <span className="self-center">{clock}</span> : null;
  const noteLine = confirmedOnly ? <div className="text-[12px] text-muted mt-1">{confirmedOnly.note}</div> : null;

  const progress = measured ? (
    <>
      <PledgeMeter
        value={pledgeCount}
        max={estimatedUnitSize!}
        valueText={hideCount ? confirmedOnly!.note : t('committee.progressLabel', { count: pledgeCount, size: estimatedUnitSize })}
      />
      {noteLine}
    </>
  ) : confirmedOnly ? (
    noteLine
  ) : (
    <div className="text-muted text-[13px]" role="status">
      {t('committee.unmeasured', { count: pledgeCount })}
    </div>
  );

  const stateLine =
    measured && variant === 'full' ? (
      <div className="text-[13px] text-muted" role="status">
        {t(`committee.state.${state}`)}
      </div>
    ) : null;

  if (variant === 'banner' && fold?.folded) {
    return (
      <FoldedCard
        art={<SignInClipboard />}
        heading={t('committee.bannerTitle')}
        status={
          measured && !hideCount
            ? t('committee.progressLabel', { count: pledgeCount, size: estimatedUnitSize })
            : confirmedOnly
              ? confirmedOnly.note
              : t('committee.unmeasured', { count: pledgeCount })
        }
      />
    );
  }

  if (variant === 'banner') {
    return (
      <div className={`relative mb-5 flex items-start rounded-md border-2 border-border bg-surface p-3 shadow-lg${wide(' sm:items-stretch sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none')}`}>
        <div className={`relative z-10 -mt-[8px] -ml-[6px] mr-2.5 w-[86px] shrink-0 self-start${wide(' sm:mt-0 sm:-ml-[9px] sm:-mr-5 sm:w-[132px] sm:self-center')}`}>
          <SignInClipboard />
        </div>
        <div className={`min-w-0 flex-1${wide(' sm:self-center sm:rounded-md sm:border-2 sm:border-border sm:bg-surface sm:py-4 sm:pr-5 sm:pl-7 sm:shadow-lg')}`}>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="font-display text-base font-semibold">{t('committee.bannerTitle')}</span>
            {countLine}
            {clockItem}
          </div>
          <div className="flex items-center gap-4 flex-wrap">
            <div className="flex-1 min-w-[12rem]">
              {progress}
            </div>
            {children && <div className="shrink-0">{children}</div>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <ClipboardCard
      heading={t('committee.heading')}
      headingAside={
        <>
          {countLine}
          {clockItem}
        </>
      }
      header={progress}
      note={stateLine && <div className="mt-2">{stateLine}</div>}
    >
      {children}
    </ClipboardCard>
  );
}
