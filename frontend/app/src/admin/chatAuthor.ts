// How an author is named in the console's chats. In the shared one the name says which side they are on.
import { useTranslation } from 'react-i18next';
import { operatorEmblem, professionalEmblem } from '../components/emblems';
import type { OperatorChatAuthor } from '../api/admin';
import { useChatRoom } from './chatRoom';

export function useChatAuthorName(): (author: OperatorChatAuthor) => string {
  const { t } = useTranslation();
  const room = useChatRoom();
  return (author) => {
    if (room !== 'shared') return author.displayName;
    if (author.role === 'professional') {
      return author.displayName ? t('professional.senderNamed', { name: author.displayName }) : t('professional.senderPlain');
    }
    return author.displayName ? t('support.senderTeam', { name: author.displayName }) : t('support.senderTeamPlain');
  };
}

export function chatAuthorEmblem(author: OperatorChatAuthor): string {
  return (author.role === 'professional' ? professionalEmblem : operatorEmblem)(author.emblemColor);
}
