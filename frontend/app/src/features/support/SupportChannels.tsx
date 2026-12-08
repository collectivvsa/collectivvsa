// A member's Contact us tab, split in two when they have report follow-ups: their own conversation with
// the operators, and the follow-ups. Layout only.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabPanel } from '../../components/ui';
import { PanelActive } from '../feed/openMarker';

type Section = 'support-own' | 'support-reports';

export function SupportChannels({
  ownThread,
  reportThreads,
  ownUnread,
  reportUnread,
  hasReports,
}: {
  ownThread: ReactNode;
  reportThreads: ReactNode;
  ownUnread: number;
  reportUnread: number;
  hasReports: boolean;
}) {
  const { t } = useTranslation();
  const [section, setSection] = useState<Section>('support-own');

  if (!hasReports) return <>{ownThread}</>;

  return (
    <>
      <Tabs
        variant="secondary"
        className="mb-4 rounded-b-md rounded-t-none shadow-[3px_3px_0_var(--color-border)]"
        tab={section}
        onChange={setSection}
        aria-label={t('support.tabsLabel')}
        tabs={[
          ['support-own', t('support.tabOwn')],
          ['support-reports', t('support.tabReports')],
        ]}
        badges={{ 'support-own': ownUnread, 'support-reports': reportUnread }}
        sublabels={{
          'support-own': t('support.tabOwnWho'),
          'support-reports': t('support.tabReportsWho'),
        }}
        marks={{
          'support-own': { name: 'bubble', side: 'left', size: 40 },
          'support-reports': { name: 'report', side: 'right', size: 44 },
        }}
      />
      <TabPanel tabKey="support-own" hidden={section !== 'support-own'}>
        <PanelActive active={section === 'support-own'}>{ownThread}</PanelActive>
      </TabPanel>
      <TabPanel tabKey="support-reports" hidden={section !== 'support-reports'}>
        <PanelActive active={section === 'support-reports'}>{reportThreads}</PanelActive>
      </TabPanel>
    </>
  );
}
