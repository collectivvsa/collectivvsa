// In a conversation, the message the sender just sent gets the arrival flash where it is, once it is
// drawn.
import { useCallback, useEffect, useRef, useState } from 'react';
import { showOwnChatMessage } from '../search/chatMatches';

export function useOwnMessageFlash(messages: ReadonlyArray<{ id: string }>): (id: string) => void {
  const pending = useRef<string | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    const id = pending.current;
    if (!id || !messages.some((m) => m.id === id)) return;
    pending.current = null;
    showOwnChatMessage(id);
  }, [asked, messages]);
  return useCallback((id: string) => {
    pending.current = id;
    setAsked((n) => n + 1);
  }, []);
}
