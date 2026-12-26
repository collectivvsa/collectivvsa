// The operators' chat tab: their own team chat, and the one they share with labor organizers.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TabPanel, Tabs } from '../components/ui';
import { OperatorChat } from './OperatorChat';

type Section = 'chat-operators' | 'chat-shared';

export function OperatorChats({ unreadTeam, unreadShared }: { unreadTeam: number; unreadShared: number }) {
  const { t } = useTranslation();
  const [section, setSection] = useState<Section>('chat-operators');
  return (
    <>
      <Tabs
        variant="secondary"
        className="mb-4 rounded-b-md rounded-t-none shadow-[3px_3px_0_var(--color-border)]"
        tab={section}
        onChange={setSection}
        aria-label={t('professionalConsole.chatTabsLabel')}
        tabs={[
          ['chat-operators', t('professionalConsole.chatTabTeam')],
          ['chat-shared', t('professionalConsole.chatTabShared')],
        ]}
        sublabels={{ 'chat-operators': t('professionalConsole.chatTabTeamWho'), 'chat-shared': t('professionalConsole.chatTabSharedWho') }}
        badges={{ 'chat-operators': unreadTeam, 'chat-shared': unreadShared }}
        marks={{
          'chat-operators': { name: 'bubble', side: 'left', size: 40 },
          'chat-shared': { name: 'handshake', side: 'right', size: 44 },
        }}
      />
      <TabPanel tabKey={section}>
        <OperatorChat key={section} room={section === 'chat-shared' ? 'shared' : 'operators'} />
      </TabPanel>
    </>
  );
}
