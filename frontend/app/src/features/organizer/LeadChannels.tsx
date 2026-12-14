// The organizers' Feed tab, in channels: the general feed every member reads, the organizers' room, the
// verified chat when this reader is in it, and each member's private conversation with the organizers.
// Each tab says who reads it.
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tabs, TabPanel } from '../../components/ui';
import { tabId } from '../../components/ui/tabIds';
import { Feed as ChatFeed } from '../participant/Feed';
import { FeedChannelProvider } from '../feed/feedChannel';
import type { PostFocus } from '../feed/postFocus';
import { PanelActive } from '../feed/openMarker';
import { FeedLoadError } from '../feed/FeedLoadError';
import { LeadTeamThreads } from '../teamThread/TeamThread';
import type { TeamThreadFocus } from '../teamThread/teamThreadOpener';
import type { useRoomFeed } from './useRoomFeed';
import type { Post } from '../../api/types';
import { RoomKeyPanel, type RoomKeyFocus } from '../e2ee/RoomKeyPanel';
import { VerifiedKeyPanel } from '../e2ee/VerifiedKeyPanel';
import { TeamKeySync } from '../e2ee/TeamKeySync';

type Channel = 'channel-feed' | 'channel-room' | 'channel-verified' | 'channel-members';

export function LeadChannels({
  initiativeId,
  generalFeed,
  generalUnread,
  room,
  verified = null,
  canPost,
  myUsername,
  isMine,
  teamWaiting,
  teamFocus,
  roomKeyFocus = null,
  myHandle = null,
  onOpenDocuments,
  membersFocus = 0,
  verifiedFocus = 0,
  postFocus = null,
  onPostFocusDone,
}: {
  initiativeId: string;
  generalFeed: ReactNode;
  generalUnread: number;
  room: ReturnType<typeof useRoomFeed>;
  verified?: ReturnType<typeof useRoomFeed> | null;
  canPost: boolean;
  myUsername: string | null;
  isMine: (post: Post) => boolean;
  teamWaiting: number;
  teamFocus?: TeamThreadFocus | null;
  myHandle?: string | null;
  roomKeyFocus?: RoomKeyFocus | null;
  onOpenDocuments?: (documentId: string) => void;
  membersFocus?: number;
  verifiedFocus?: number;
  postFocus?: PostFocus | null;
  onPostFocusDone?: (nonce: number) => void;
}) {
  const { t } = useTranslation();
  const [channel, setChannel] = useState<Channel>('channel-feed');
  const [servedFocus, setServedFocus] = useState(0);
  if (postFocus && postFocus.nonce !== servedFocus) {
    setServedFocus(postFocus.nonce);
    setChannel(postFocus.channel === 'verified' && verified ? 'channel-verified' : 'channel-feed');
  }
  useEffect(() => {
    if (!teamFocus) return;
    setChannel('channel-members');
    requestAnimationFrame(() => {
      try {
        document.getElementById(tabId('channel-members'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [teamFocus]);
  useEffect(() => {
    if (membersFocus <= 0) return;
    setChannel('channel-members');
    requestAnimationFrame(() => {
      try {
        document.getElementById(tabId('channel-members'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [membersFocus]);
  useEffect(() => {
    if (verifiedFocus <= 0 || !verified) return;
    setChannel('channel-verified');
    requestAnimationFrame(() => {
      try {
        document.getElementById(tabId('channel-verified'))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [verifiedFocus]);
  useEffect(() => {
    if (!roomKeyFocus) return;
    setChannel('channel-room');
    requestAnimationFrame(() => {
      try {
        document.getElementById('room-key-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [roomKeyFocus]);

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
          ['channel-room', t('organizerRoom.channelRoom')],
          ...(verified ? ([['channel-verified', t('verifiedChat.channel')]] as [Channel, string][]) : []),
          ['channel-members', t('teamThread.leadChannel')],
        ]}
        badges={{ 'channel-feed': generalUnread, 'channel-room': room.unread, 'channel-verified': verified?.unread ?? 0, 'channel-members': teamWaiting }}
        sublabels={{
          'channel-feed': t('organizerRoom.channelFeedWho'),
          'channel-room': t('organizerRoom.channelRoomWho'),
          'channel-verified': t('verifiedChat.channelWho'),
          'channel-members': t('teamThread.leadChannelWho'),
        }}
        marks={{
          'channel-feed': { name: 'groupHat', side: 'left', size: 48 },
          'channel-room': { name: 'userStarHat', side: 'right', size: 40 },
          'channel-verified': { name: 'userCheckHat', side: 'left', size: 40 },
          'channel-members': { name: 'thread', side: 'right', size: 40 },
        }}
      />
      <TabPanel tabKey="channel-feed" hidden={channel !== 'channel-feed'}>
        <PanelActive active={channel === 'channel-feed'}>{generalFeed}</PanelActive>
      </TabPanel>
      <TabPanel tabKey="channel-room" hidden={channel !== 'channel-room'}>
        <PanelActive active={channel === 'channel-room'}>
          <div id="room-key-panel">
            <RoomKeyPanel initiativeId={initiativeId} myHandle={myHandle} focus={roomKeyFocus} />
          </div>
          {room.isError ? (
            <FeedLoadError onRetry={room.refetch} />
          ) : (
            <FeedChannelProvider channel="room">
              <ChatFeed
                initiativeId={initiativeId}
                posts={room.posts}
                onOpenDocuments={onOpenDocuments}
                canPost={canPost}
                myUsername={myUsername}
                myHandle={myHandle}
                isOwnPost={isMine}
                canShare
                readAt={room.readAt}
                markerReady={room.markerReady}
                onRead={room.markRead}
                onLoadOlder={room.loadOlder}
                hasMore={room.hasMore}
                isLoadingOlder={room.isLoadingOlder}
                onLoadNewer={room.loadNewer}
                hasNewer={room.hasNewer}
                isLoadingNewer={room.isLoadingNewer}
                loadAround={room.loadAround}
                onJumpToNewest={room.loadNewest}
              />
            </FeedChannelProvider>
          )}
        </PanelActive>
      </TabPanel>
      {verified && (
        <TabPanel tabKey="channel-verified" hidden={channel !== 'channel-verified'}>
          <PanelActive active={channel === 'channel-verified'}>
            <VerifiedKeyPanel initiativeId={initiativeId} myHandle={myHandle} />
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
                  isOwnPost={isMine}
                  canShare
                  canPoll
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
                  seekRequest={postFocus?.channel === 'verified' ? postFocus : null}
                  onSeekDone={onPostFocusDone}
                />
              </FeedChannelProvider>
            )}
          </PanelActive>
        </TabPanel>
      )}
      <TabPanel tabKey="channel-members" hidden={channel !== 'channel-members'}>
        <TeamKeySync initiativeId={initiativeId} />
        <LeadTeamThreads initiativeId={initiativeId} active={channel === 'channel-members'} focus={teamFocus} myHandle={myHandle} />
      </TabPanel>
    </>
  );
}
