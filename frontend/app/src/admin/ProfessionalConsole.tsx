// The console a labor organizer gets after sign-in: members' conversations with them, a chat among
// themselves, a chat shared with the operators, and their own settings. Nothing else of the operator console
// is here, and the server refuses it whatever this screen shows.
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { TabPanel, Tabs } from '../components/ui';
import { useAnchorReset } from '../features/chat/anchorMode';
import { fetchProfessionalStatus } from '../api/admin';
import { useAdminAuth } from './AdminAuthContext';
import { ConsoleHeader } from './ConsoleHeader';
import { OperatorChat } from './OperatorChat';
import { OperatorSettings } from './OperatorSettings';
import { SupportInbox } from './SupportInbox';
import { useUnreadChat } from './useUnreadChat';

type ProfessionalTab = 'conversations' | 'chat' | 'shared' | 'settings';
const TABS: ProfessionalTab[] = ['conversations', 'chat', 'shared', 'settings'];
const REFETCH_MS = 15_000;

export function ProfessionalConsole() {
  const { t } = useTranslation();
  const { adminFetch } = useAdminAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const raw = searchParams.get('tab');
  const tab: ProfessionalTab = TABS.includes(raw as ProfessionalTab) ? (raw as ProfessionalTab) : 'conversations';
  useAnchorReset(tab !== 'settings');

  const status = useQuery({
    queryKey: ['admin', 'professional-status'],
    queryFn: () => fetchProfessionalStatus(adminFetch),
    refetchInterval: REFETCH_MS,
    retry: false,
  });
  const unreadOwn = useUnreadChat('professionals');
  const unreadShared = useUnreadChat('shared');

  return (
    <div>
      <ConsoleHeader title={t('professionalConsole.title')} />
      <Tabs
        tab={tab}
        onChange={(next) => setSearchParams(next === 'conversations' ? {} : { tab: next })}
        aria-label={t('professionalConsole.tabsLabel')}
        badges={{ conversations: status.data?.awaitingReply ?? 0, chat: unreadOwn, shared: unreadShared }}
        tabs={[
          ['conversations', t('professionalConsole.tabConversations')],
          ['chat', t('professionalConsole.tabOwnChat')],
          ['shared', t('professionalConsole.tabShared')],
          ['settings', t('professionalConsole.tabSettings')],
        ]}
      />
      {tab === 'conversations' && (
        <TabPanel tabKey="conversations">
          {status.data?.open === false && (
            <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-2.5 mb-4 text-[13px]">
              {t('professionalConsole.notOpen')}
            </div>
          )}
          <SupportInbox inbox="professionals" deepLink={{ handle: searchParams.get('handle') ?? undefined }} />
        </TabPanel>
      )}
      {tab === 'chat' && (
        <TabPanel tabKey="chat">
          <OperatorChat key="professionals" room="professionals" viewer="professional" />
        </TabPanel>
      )}
      {tab === 'shared' && (
        <TabPanel tabKey="shared">
          <OperatorChat key="shared" room="shared" viewer="professional" />
        </TabPanel>
      )}
      {tab === 'settings' && (
        <TabPanel tabKey="settings">
          <OperatorSettings account="professional" />
        </TabPanel>
      )}
    </div>
  );
}
