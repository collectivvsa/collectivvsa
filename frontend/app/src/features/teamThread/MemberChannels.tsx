// A member's Feed tab: the general feed, the Verified chat for a member verified in person, and their
// conversation with the organizing team. The Verified tab is drawn only for a member who is in it.
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabPanel } from '../../components/ui';
import { tabId } from '../../components/ui/tabIds';
import { PanelActive } from '../feed/openMarker';
import { MemberTeamThread } from './TeamThread';
import { Feed as ChatFeed } from '../participant/Feed';
import { VerifiedKeyPanel, type VerifiedKeyFocus } from '../e2ee/VerifiedKeyPanel';
import { FeedChannelProvider } from '../feed/feedChannel';
import { FeedLoadError } from '../feed/FeedLoadError';
import type { useRoomFeed } from '../organizer/useRoomFeed';

type Channel = 'channel-feed' | 'channel-verified' | 'channel-team';

export function MemberChannels({
  initiativeId,
  generalFeed,
  generalUnread,
  team,
  verified = null,
  canPost = true,
  myUsername = null,
  myHandle = null,
  onOpenDocuments,
  verifiedKeyFocus = null,
  teamFocus = null,
}: {
  initiativeId: string;
  generalFeed: ReactNode;
  generalUnread: number;
  team: { readAt: string; ready: boolean; markRead: (iso: string) => void; unread: number };
  verified?: ReturnType<typeof useRoomFeed> | null;
  canPost?: boolean;
  myUsername?: string | null;
  myHandle?: string | null;
  onOpenDocuments?: (documentId: string) => void;
  verifiedKeyFocus?: VerifiedKeyFocus | null;
  teamFocus?: { nonce: number; messageId?: string } | null;
}) {
  const { t } = useTranslation();
  const [channel, setChannel] = useState<Channel>('channel-feed');
  const hasVerified = verified != null;
  useEffect(() => {
    if (!verifiedKeyFocus || !hasVerified) return;
    setChannel('channel-verified');
    requestAnimationFrame(() => {
      try {
        document.getElementById('verified-key-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [verifiedKeyFocus, hasVerified]);
  useEffect(() => {
    if (!teamFocus) return;
    setChannel('channel-team');
    requestAnimationFrame(() => {
      try {
        document.getElementById(tabId('channel-team'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [teamFocus]);

  return (
    <>
      <Tabs
        variant="secondary"
        className="mb-4 rounded-b-md rounded-t-none shadow-[3px_3px_0_var(--color-border)]"
        tab={channel}
        onChange={setChannel}
        aria-label={t('organizerRoom.channelsLabel')}
        tabs={[
          ['channel-feed', t('organizerRoom.channelFeed')],
          ...(verified ? ([['channel-verified', t('verifiedChat.channel')]] as [Channel, string][]) : []),
          ['channel-team', t('teamThread.channel')],
        ]}
        badges={{ 'channel-feed': generalUnread, 'channel-verified': verified?.unread ?? 0, 'channel-team': team.unread }}
        sublabels={{
          'channel-feed': t('organizerRoom.channelFeedWho'),
          'channel-verified': t('verifiedChat.channelWho'),
          'channel-team': t('teamThread.channelWho'),
        }}
        marks={{
          'channel-feed': { name: 'groupHat', side: 'left', size: 48 },
          'channel-verified': { name: 'userCheckHat', side: 'left', size: 40 },
          'channel-team': { name: 'userStarHat', side: 'right', size: 40 },
        }}
      />
      <TabPanel tabKey="channel-feed" hidden={channel !== 'channel-feed'}>
        <PanelActive active={channel === 'channel-feed'}>{generalFeed}</PanelActive>
      </TabPanel>
      {verified && (
        <TabPanel tabKey="channel-verified" hidden={channel !== 'channel-verified'}>
          <PanelActive active={channel === 'channel-verified'}>
            <div id="verified-key-panel">
              <VerifiedKeyPanel initiativeId={initiativeId} myHandle={myHandle} focus={verifiedKeyFocus} />
            </div>
            {verified.isError ? (
              <FeedLoadError onRetry={verified.refetch} />
            ) : (
              <FeedChannelProvider channel="verified">
                <ChatFeed
                  initiativeId={initiativeId}
                  posts={verified.posts}
                  onOpenDocuments={onOpenDocuments}
                  canPost={canPost}
                  myUsername={myUsername}
                  myHandle={myHandle}
                  readAt={verified.readAt}
                  markerReady={verified.markerReady}
                  onRead={verified.markRead}
                  onLoadOlder={verified.loadOlder}
                  hasMore={verified.hasMore}
                  isLoadingOlder={verified.isLoadingOlder}
                  onLoadNewer={verified.loadNewer}
                  hasNewer={verified.hasNewer}
                  isLoadingNewer={verified.isLoadingNewer}
                  loadAround={verified.loadAround}
                  onJumpToNewest={verified.loadNewest}
                />
              </FeedChannelProvider>
            )}
          </PanelActive>
        </TabPanel>
      )}
      <TabPanel tabKey="channel-team" hidden={channel !== 'channel-team'}>
        <PanelActive active={channel === 'channel-team'}>
          <MemberTeamThread
            initiativeId={initiativeId}
            active={channel === 'channel-team'}
            readAt={team.readAt}
            markerReady={team.ready}
            onRead={team.markRead}
            myHandle={myHandle}
            seekMessage={teamFocus?.messageId ? { id: teamFocus.messageId, nonce: teamFocus.nonce } : null}
          />
        </PanelActive>
      </TabPanel>
    </>
  );
}
