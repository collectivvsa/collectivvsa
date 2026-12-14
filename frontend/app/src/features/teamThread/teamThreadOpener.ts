// Lets any part of an organizer's dashboard open a member's conversation with the organizing team, by
// handle.
import { createContext, useContext } from 'react';

export type OpenTeamThread = (member: { handle: string; name: string; messageId?: string }) => void;

export const TeamThreadOpener = createContext<OpenTeamThread | null>(null);

export function useTeamThreadOpener(): OpenTeamThread | null {
  return useContext(TeamThreadOpener);
}

export interface TeamThreadFocus {
  handle: string;
  name: string;
  nonce: number;
  messageId?: string;
}
