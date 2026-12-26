// A member's Contact tab, split into sections: their own conversation with the operators, the one with
// labor organizers, grayed out where nobody can write to them yet, and report follow-ups when they
// have any. Layout only.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabPanel } from '../../components/ui';
import { PanelActive } from '../feed/openMarker';
import { ProfessionalSoon } from './ProfessionalSoon';

export type ProfessionalSection = 'open' | 'soon' | 'withdrawn';

export function professionalSection(offered: boolean | undefined, owesAcceptance: boolean): ProfessionalSection {
  if (owesAcceptance) return 'withdrawn';
  return offered === true ? 'open' : 'soon';
}

export function contactUsHasSections(professional: ProfessionalSection, hasReports: boolean): boolean {
  return professional !== 'withdrawn' || hasReports;
}

type Section = 'support-own' | 'support-professional' | 'support-reports';

export function SupportChannels({
  ownThread,
  professional,
  professionalThread,
  reportThreads,
  ownUnread,
  professionalUnread,
  reportUnread,
  hasReports,
}: {
  ownThread: ReactNode;
  professional: ProfessionalSection;
  professionalThread: ReactNode;
  reportThreads: ReactNode;
  ownUnread: number;
  professionalUnread: number;
  reportUnread: number;
  hasReports: boolean;
}) {
  const { t } = useTranslation();
  const [chosen, setSection] = useState<Section>('support-own');
  const section: Section =
    (chosen === 'support-reports' && !hasReports) || (chosen === 'support-professional' && professional === 'withdrawn') ? 'support-own' : chosen;

  if (!contactUsHasSections(professional, hasReports)) return <>{ownThread}</>;

  const soon = professional === 'soon';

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
          ...(professional === 'withdrawn' ? [] : [['support-professional', t('professional.tab')] as [Section, string]]),
          ...(hasReports ? [['support-reports', t('support.tabReports')] as [Section, string]] : []),
        ]}
        badges={{ 'support-own': ownUnread, 'support-professional': professional === 'open' ? professionalUnread : 0, 'support-reports': reportUnread }}
        dimmed={soon ? ['support-professional'] : undefined}
        narrowStack
        sublabels={{
          'support-own': t('support.tabOwnWho'),
          'support-professional': soon ? t('professional.tabSoon') : t('professional.tabWho'),
          'support-reports': t('support.tabReportsWho'),
        }}
        marks={{
          'support-own': { name: 'bubble', side: 'left', size: 40 },
          'support-professional': { name: 'handshake', side: 'right', size: 44 },
          'support-reports': { name: 'report', side: 'right', size: 44 },
        }}
      />
      <TabPanel tabKey="support-own" hidden={section !== 'support-own'}>
        <PanelActive active={section === 'support-own'}>{ownThread}</PanelActive>
      </TabPanel>
      {professional !== 'withdrawn' && (
        <TabPanel tabKey="support-professional" hidden={section !== 'support-professional'}>
          <PanelActive active={section === 'support-professional'}>{soon ? <ProfessionalSoon /> : professionalThread}</PanelActive>
        </TabPanel>
      )}
      {hasReports && (
        <TabPanel tabKey="support-reports" hidden={section !== 'support-reports'}>
          <PanelActive active={section === 'support-reports'}>{reportThreads}</PanelActive>
        </TabPanel>
      )}
    </>
  );
}
