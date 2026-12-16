// The safety note at the top of a chat that anyone can choose any username, so a real name is a claim.
// Once dismissed, it stays away for seven days.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { NoteMark } from '../../components/noteMarks';
import { useAuth } from '../../auth/AuthContext';
import { dismissIdentityNotice } from '../../api/participants';
import type { ParticipantSelf } from '../../api/types';

const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

// The dismissal time is sent to the server, which keeps it on the member's own row, and is copied into
// this browser's local storage, which every session change clears. The later of the two counts.
const storageKey = (initiativeId: string) => `chat-identity-notice-dismissed-at:${initiativeId}`;

function cachedAt(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    const at = Number(raw);
    return raw && Number.isFinite(at) ? at : 0;
  } catch {
    return 0;
  }
}

export function dismissedAt(key: string, fromServer: string | null | undefined): number {
  const server = fromServer ? Date.parse(fromServer) : 0;
  return Math.max(cachedAt(key), Number.isFinite(server) ? server : 0);
}

export function ChatIdentityNotice({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const key = storageKey(initiativeId);

  const self = queryClient.getQueryData<ParticipantSelf>(['participant-self']);
  const [dismissedNow, setDismissedNow] = useState(false);

  const save = useMutation({
    mutationFn: () => dismissIdentityNotice(authFetch, initiativeId),
    onSuccess: (result) => {
      queryClient.setQueryData<ParticipantSelf>(['participant-self'], (old) =>
        old ? { ...old, identityNoticeDismissedAt: result.dismissedAt } : old,
      );
    },
  });

  const at = dismissedAt(key, self?.identityNoticeDismissedAt);
  if (dismissedNow || (at > 0 && Date.now() - at < COOLDOWN_MS)) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(key, String(Date.now()));
    } catch {
    }
    setDismissedNow(true);
    save.mutate();
  };

  return (
    <div className="relative flex items-start gap-2 rounded-md border border-border/60 bg-surface px-3 py-2 pr-8 text-muted text-[12px] leading-snug">
      <p>{t('feed.identityNotice')}</p>
      <button
        type="button"
        onClick={dismiss}
        aria-label={t('feed.dismissNotice')}
        title={t('feed.dismissNotice')}
        className="mark-lift absolute top-1.5 right-1.5 bg-transparent border-none text-border cursor-pointer p-0 leading-none"
      >
        <NoteMark name="close" fill="var(--mark-quiet)" size={21} />
      </button>
    </div>
  );
}
