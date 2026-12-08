// The banner for the operators' notices to every group, asked for every 15 seconds. Dismissing a notice is
// remembered on this device only and is not sent to the server.
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { getBroadcasts } from '../../api/broadcasts';
import type { Broadcast } from '../../api/types';
import { Linkify } from '../../components/Linkify';
import { Avatar, DEFAULT_AVATAR } from '../../components/avatars';
import { operatorEmblem } from '../../components/emblems';
import { useDismissedBroadcasts } from './useDismissedBroadcasts';
import { formatDate } from '../../i18n/dates';

const POLL_MS = 15_000;

function formatBannerDate(iso: string): string {
  return formatDate(iso, { month: 'short', day: 'numeric' });
}

function BroadcastCard({ broadcast, onDismiss }: { broadcast: Broadcast; onDismiss: () => void }) {
  const { t } = useTranslation();
  const warning = broadcast.level === 'warning';
  const author = broadcast.authorDisplayName
    ? t('support.senderTeam', { name: broadcast.authorDisplayName })
    : t('support.senderTeamPlain');
  return (
    <div
      role="status"
      className={`relative rounded-md px-4 py-3 pr-10 text-[13px] ${
        warning
          ? 'bg-note-bg border-2 border-gold/60 text-note-fg'
          : 'bg-note-bg border border-note-fg/30 text-note-fg'
      }`}
    >
      <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wide opacity-70 mb-3">
        {warning ? (
          <Mark name="warning" className="h-4 w-auto shrink-0" />
        ) : (
          <Mark name="info" className="h-4 w-auto shrink-0" fill="var(--mark-neutral)" />
        )}
        <span>{t('broadcast.globalTag')}</span>
      </div>
      <div className="flex items-start gap-2.5">
        <Avatar
          avatarKey={broadcast.authorAvatar ?? DEFAULT_AVATAR}
          size={38}
          emblem={operatorEmblem(broadcast.authorEmblemColor)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 font-semibold">
            <span>{author}</span>
            <span className="font-normal opacity-70">{formatBannerDate(broadcast.createdAt)}</span>
          </div>
          <div className="whitespace-pre-wrap leading-relaxed">
            <Linkify text={broadcast.body} />
          </div>
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('broadcast.dismiss')}
        className="absolute top-2 right-2 bg-transparent border-none text-current opacity-60 hover:opacity-100 cursor-pointer p-1 leading-none"
      >
        <Mark name="close" className="h-5 w-auto shrink-0" />
      </button>
    </div>
  );
}

export function BroadcastBanner({ className = '' }: { className?: string }) {
  const { authFetch } = useAuth();
  const { isDismissed, dismiss } = useDismissedBroadcasts();

  const query = useQuery({
    queryKey: ['broadcasts'],
    queryFn: () => getBroadcasts(authFetch),
    refetchInterval: POLL_MS,
    retry: false,
  });

  const visible = (query.data ?? []).filter((b) => !isDismissed(b.id));
  if (visible.length === 0) return null;

  return (
    <div className={`flex flex-col gap-2 ${className}`}>
      {visible.map((b) => (
        <BroadcastCard key={b.id} broadcast={b} onDismiss={() => dismiss(b.id)} />
      ))}
    </div>
  );
}
