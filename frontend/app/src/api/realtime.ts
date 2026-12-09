// The live-updates connection for a group. The access token travels as a WebSocket subprotocol, never in
// the address, and a new connection waits out a vouch scan's quiet window.
import { useEffect, useRef } from 'react';
import type { QueryKey } from '@tanstack/react-query';
import { API_BASE_URL } from './client';
import { noteRequestSent, requestsHeld, requestsResume } from './quiet';
import type { RealtimeEvent } from './types';

const WS_TOKEN_PROTOCOL = 'cva-access-token';

function wsUrl(): string {
  const url = new URL('/ws', API_BASE_URL);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return url.toString();
}

const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

// After a dropped connection the app asks again for what live events keep current, a few seconds late at
// random so a group's apps do not all ask at once.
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
    ['checkin-code', initiativeId],
    ['verified-checkin-code', initiativeId],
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
    if (!accessToken) {
      return;
    }

    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let attempts = 0;
    let catchUpTimer: ReturnType<typeof setTimeout> | null = null;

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
          catchUpTimer = setTimeout(() => {
            catchUpTimer = null;
            onReconnectRef.current?.();
          }, catchUpDelayMs());
        }
      });
      socket.addEventListener('message', (message) => {
        try {
          const event = JSON.parse(message.data as string) as RealtimeEvent;
          onEventRef.current(event);
        } catch {
        }
      });
      socket.addEventListener('close', () => {
        if (stopped) return;
        missed.current = true;
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS);
        attempts += 1;
        reconnectTimer = setTimeout(connectWhenQuiet, delay);
      });
    }

    connectWhenQuiet();

    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (catchUpTimer) {
        clearTimeout(catchUpTimer);
        missed.current = true;
      }
      socket?.close();
    };
  }, [accessToken]);
}
