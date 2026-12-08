// The "New messages" line drawn before the first unread entry in a chat, where the chat opens on return.
// Visual only.
import { useTranslation } from 'react-i18next';

export const NEW_DIVIDER_ID = 'chat-new-divider';
export const NEW_DIVIDER_SELECTOR = `#${NEW_DIVIDER_ID}`;

export function NewMessagesDivider() {
  const { t } = useTranslation();
  return (
    <div id={NEW_DIVIDER_ID} className="flex items-center gap-2 py-0.5 select-none" role="separator">
      <span className="h-px flex-1 bg-red/40" />
      <span className="text-red text-[11px] font-bold uppercase tracking-wide">{t('feed.newDivider')}</span>
      <span className="h-px flex-1 bg-red/40" />
    </div>
  );
}
