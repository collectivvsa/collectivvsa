// The group's current state as badges (gathering support, a strike, a check-in, a meeting, a structure
// test, a union drive), read from the group's summary.
import { useTranslation } from 'react-i18next';
import type { InitiativeSummary } from '../api/types';

const badgeBase =
  'font-body text-xs font-bold px-2 py-0.5 rounded-sm uppercase tracking-wide border-2 text-center whitespace-nowrap';

interface Badge {
  key: string;
  label: string;
  className: string;
}

export function InitiativeState({ initiative, className = '' }: { initiative: InitiativeSummary; className?: string }) {
  const { t } = useTranslation();
  const now = Date.now();
  const strikeStarted = Boolean(initiative.strikeDate && now >= new Date(initiative.strikeDate).getTime());
  const meetingStarted = Boolean(initiative.meetingDate && now >= new Date(initiative.meetingDate).getTime());

  const badges: Badge[] = [
    { key: 'gathering', label: t('initiativeState.gathering'), className: `${badgeBase} text-teal border-teal` },
  ];

  if (initiative.strikeDate) {
    badges.push(
      strikeStarted
        ? { key: 'strike', label: t('initiativeState.strikeUnderway'), className: `${badgeBase} bg-red text-bg border-red` }
        : { key: 'strike', label: t('initiativeState.strikeScheduled'), className: `${badgeBase} text-red border-red` },
    );
  }
  if (initiative.checkinActive) {
    badges.push({ key: 'checkin', label: t('initiativeState.checkinLive'), className: `${badgeBase} bg-gold text-on-gold border-gold` });
  }
  if (initiative.meetingDate) {
    badges.push(
      meetingStarted
        ? { key: 'meeting', label: t('initiativeState.meetingUnderway'), className: `${badgeBase} bg-green text-bg border-green` }
        : { key: 'meeting', label: t('initiativeState.meetingScheduled'), className: `${badgeBase} text-green border-green` },
    );
  }
  if (initiative.majorityTest) {
    badges.push({ key: 'test', label: t('majorityTest.mode'), className: `${badgeBase} text-olive border-olive` });
  }
  if (initiative.unionDriveStartedAt) {
    badges.push({ key: 'unionDrive', label: t('initiativeState.unionDrive'), className: `${badgeBase} text-gold border-gold` });
  }
  if (initiative.hasExistingUnion) {
    badges.push({ key: 'existingUnion', label: t('initiativeState.unionWorkplace'), className: `${badgeBase} text-muted border-muted` });
  }

  return (
    <div className={`flex flex-wrap items-start gap-1.5 sm:flex-col sm:flex-nowrap sm:items-stretch ${className}`}>
      {badges.map((b) => (
        <span key={b.key} className={b.className}>
          {b.label}
        </span>
      ))}
    </div>
  );
}
