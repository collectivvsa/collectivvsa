// The live-updates connection for a group. The access token travels as a WebSocket subprotocol, never in
// the address, and a new connection waits out a vouch scan's quiet window.
import { useEffect, useRef } from 'react';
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

export function useRealtimeChannel(accessToken: string | null, onEvent: (event: RealtimeEvent) => void): void {
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!accessToken) {
      return;
    }

    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let attempts = 0;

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
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS);
        attempts += 1;
        reconnectTimer = setTimeout(connectWhenQuiet, delay);
      });
    }

    connectWhenQuiet();

    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [accessToken]);
}
