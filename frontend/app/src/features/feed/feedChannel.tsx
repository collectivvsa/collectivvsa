import { createContext, useContext, type ReactNode } from 'react';
import type { FeedChannel } from '../../api/postsCache';

const FeedChannelContext = createContext<FeedChannel>('feed');

export function FeedChannelProvider({ channel, children }: { channel: FeedChannel; children: ReactNode }) {
  return <FeedChannelContext.Provider value={channel}>{children}</FeedChannelContext.Provider>;
}

export function useFeedChannel(): FeedChannel {
  return useContext(FeedChannelContext);
}
