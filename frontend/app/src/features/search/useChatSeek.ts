// Opens a message in a conversation, loading older messages until it is there when it is not on screen.
import { useCallback } from 'react';
import { useSeekPost } from '../feed/useSeekPost';
import { scrollToChatRow } from './chatMatches';

export function useChatSeek(pager: { loadOlder: () => void | Promise<void>; hasMore: boolean }): (id: string) => void {
  const { seek } = useSeekPost({ onLoadOlder: pager.loadOlder, hasMore: pager.hasMore, jump: scrollToChatRow });
  return useCallback((id: string) => seek({ id, createdAt: '' }), [seek]);
}
