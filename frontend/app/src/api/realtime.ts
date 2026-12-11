// The live-updates connection for a group. The access token travels as a WebSocket subprotocol, never in
// the address, and a new connection waits out a vouch scan's quiet window.
import { useEffect, useRef } from 'react';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { API_BASE_URL, type Fetcher } from './client';
import { listPostHeads, listPosts, listRoomPosts, listVerifiedPosts, type ListPostsOptions } from './posts';
import { FEED_CHANNELS, postsQueryKey, refreshHeldPosts, type FeedChannel } from './postsCache';
import { noteRequestSent, requestsHeld, requestsResume } from './quiet';
import type { RealtimeEvent } from './types';

import { setVisibleTimeout } from '../lib/visibleTimers';
import { isDemo } from '../demo/flag';

const TOKEN_CLOSES = new Set(['missing_token', 'invalid_token', 'token_expired', 'revoked', 'session_revoked']);
const WS_TOKEN_PROTOCOL = 'cva-access-token';

function wsUrl(): string {
  const url = new URL('/ws', API_BASE_URL);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

// After a dropped connection the app asks again for what live events keep current, one to thirty seconds
// late at random so a group's apps do not all ask at once.
export function catchUpDelayMs(random: number = Math.random()): number {
  return 1_000 + Math.floor(random * 29_000);
}

export function catchUpKeys(initiativeId: string): QueryKey[] {
  return [
    ['participant-self'],
    ['initiative', initiativeId],
    ['verified', initiativeId],
    ['verified-events', initiativeId],
    ['read-markers', initiativeId],
    ['references'],
    ['participation', initiativeId],
    ['posts', initiativeId],
    ['room-posts', initiativeId],
    ['verified-posts', initiativeId],
    ['participants', initiativeId],
    ['members', initiativeId],
    ['lead-context', initiativeId],
    ['co-organizer-outcomes', initiativeId],
    ['lead-names', initiativeId],
    ['organizer-handover', initiativeId],
    ['organizer-reissue', initiativeId],
    ['organizer-returns', initiativeId],
    ['checkin-code', initiativeId],
    ['verified-checkin-code', initiativeId],
  ];
}

// Catching up after a dropped connection: each view on screen that live events keep current is asked for
// again, and the posts each chat holds further up are checked for edits, deletions and takedowns made
// meanwhile.
export function catchUpAfterDrop(queryClient: QueryClient, initiativeId: string, fetcher: Fetcher): void {
  for (const queryKey of catchUpKeys(initiativeId)) {
    const asked = queryClient.refetchQueries({ queryKey, type: 'active' });
    const channel = FEED_CHANNELS.find((c) => JSON.stringify(postsQueryKey(initiativeId, c)) === JSON.stringify(queryKey));
    if (!channel) continue;
    void asked.then(() => refreshHeldPosts(queryClient, initiativeId, channel, channelFetchers(fetcher, initiativeId, channel)));
  }
}

export function channelFetchers(fetcher: Fetcher, initiativeId: string, channel: FeedChannel) {
  const page = channel === 'room' ? listRoomPosts : channel === 'verified' ? listVerifiedPosts : listPosts;
  return {
    heads: (opts: ListPostsOptions) => listPostHeads(fetcher, initiativeId, channel, opts),
    page: (opts: ListPostsOptions) => page(fetcher, initiativeId, opts),
  };
}

export function teamChangedKeys(initiativeId: string): QueryKey[] {
  return [
    ['co-organizer-outcomes', initiativeId],
    ['lead-names', initiativeId],
    ['participants', initiativeId],
    ['lead-context', initiativeId],
    ['organizer-handover', initiativeId],
    ['organizer-reissue', initiativeId],
    ['organizer-returns', initiativeId],
  ];
}

export function useRealtimeChannel(
  accessToken: string | null,
  onEvent: (event: RealtimeEvent) => void,
  onReconnect?: () => void,
): void {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onReconnectRef = useRef(onReconnect);
  onReconnectRef.current = onReconnect;
  const missed = useRef(false);

  useEffect(() => {
    if (!accessToken || isDemo()) {
      return;
    }

    let socket: WebSocket | null = null;
    let reconnectTimer: { cancel: () => void } | null = null;
    let stopped = false;
    let attempts = 0;
    let catchUpTimer: { cancel: () => void } | null = null;

    function connectWhenQuiet() {
      if (!requestsHeld()) {
        connect();
        return;
      }
      void requestsResume().then(() => {
        if (!stopped) connect();
      });
    }

    function connect() {
      noteRequestSent();
      socket = new WebSocket(wsUrl(), [WS_TOKEN_PROTOCOL, accessToken!]);
      socket.addEventListener('open', () => {
        attempts = 0;
        if (missed.current) {
          missed.current = false;
          const cancel = setVisibleTimeout(() => {
            catchUpTimer = null;
            onReconnectRef.current?.();
          }, catchUpDelayMs());
          catchUpTimer = { cancel };
        }
      });
      socket.addEventListener('message', (message) => {
        try {
          const event = JSON.parse(message.data as string) as RealtimeEvent;
          onEventRef.current(event);
        } catch {
        }
      });
      socket.addEventListener('close', (event?: CloseEvent) => {
        if (stopped) return;
        missed.current = true;
        if (event?.code === 4401 && TOKEN_CLOSES.has(event.reason)) return;
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS);
        attempts += 1;
        const cancel = setVisibleTimeout(connectWhenQuiet, delay);
        reconnectTimer = { cancel };
      });
    }

    connectWhenQuiet();

    return () => {
      stopped = true;
      reconnectTimer?.cancel();
      if (catchUpTimer) {
        catchUpTimer.cancel();
        missed.current = true;
      }
      socket?.close();
    };
  }, [accessToken]);
}
