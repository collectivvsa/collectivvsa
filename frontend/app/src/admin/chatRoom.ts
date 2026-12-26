// Which of the console's chats the messages on screen belong to, for the parts of a chat that load their own.
import { createContext, useContext } from 'react';
import type { ChatRoom } from '../api/admin';

const ChatRoomContext = createContext<ChatRoom | null>(null);
export const ChatRoomProvider = ChatRoomContext.Provider;

export function useChatRoom(): ChatRoom {
  const room = useContext(ChatRoomContext);
  if (room === null) throw new Error('useChatRoom must be used inside a chat');
  return room;
}

export const chatKey = (room: ChatRoom): readonly [string, string] => (room === 'operators' ? ['admin', 'operator-chat'] : ['admin', `${room}-chat`]);

export const chatReadKey = (room: ChatRoom): string => `read:admin-${room === 'operators' ? 'operator' : room}-chat`;
