// The three sub-tabs of the organizer's Roster tab and of everyone else's Members tab: the member list,
// the organizing cards and the participation history. All three stay mounted, the inactive ones hidden.
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabPanel } from '../../components/ui';

type Section = 'roster-members' | 'roster-organizing' | 'roster-history';

export function RosterSections({
  members,
  organizing,
  history,
  membersFocus = 0,
  organizingFocus = null,
}: {
  members: ReactNode;
  organizing: ReactNode;
  history: ReactNode;
  membersFocus?: number;
  organizingFocus?: { nonce: number; anchor: string } | null;
}) {
  const { t } = useTranslation();
  const [section, setSection] = useState<Section>('roster-members');
  useEffect(() => {
    if (membersFocus > 0) setSection('roster-members');
  }, [membersFocus]);
  useEffect(() => {
    if (!organizingFocus) return;
    setSection('roster-organizing');
    const { anchor } = organizingFocus;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        try {
          document.getElementById(anchor)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch {
        }
      }),
    );
  }, [organizingFocus?.nonce]);

  return (
    <>
      <Tabs
        variant="secondary"
        className="mb-4 rounded-b-md rounded-t-none shadow-[3px_3px_0_var(--color-border)]"
        tab={section}
        onChange={setSection}
        aria-label={t('roster.sectionsLabel')}
        tabs={[
          ['roster-members', t('roster.tabMembers')],
          ['roster-organizing', t('roster.tabOrganizing')],
          ['roster-history', t('roster.tabHistory')],
        ]}
        sublabels={{
          'roster-members': t('organizerRoom.channelFeedWho'),
          'roster-organizing': t('roster.tabOrganizingWho'),
          'roster-history': t('roster.tabHistoryWho'),
        }}
        marks={{
          'roster-members': { name: 'groupHat', side: 'left', size: 48 },
          'roster-organizing': { name: 'ladder', side: 'right', size: 40 },
          'roster-history': { name: 'chart', side: 'right', size: 40 },
        }}
        narrowStack
      />
      <TabPanel tabKey="roster-members" hidden={section !== 'roster-members'}>
        {members}
      </TabPanel>
      <TabPanel tabKey="roster-organizing" hidden={section !== 'roster-organizing'}>
        {organizing}
      </TabPanel>
      <TabPanel tabKey="roster-history" hidden={section !== 'roster-history'}>
        {history}
      </TabPanel>
    </>
  );
}
