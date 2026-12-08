// The moderation controls in a post's menu, for the organizers: delete any post, and mute or unmute the
// member who wrote it. An organizer's or co-organizer's post can be deleted, but its author cannot be
// muted from here.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { deletePost, muteParticipant, unmuteParticipant } from '../../api/posts';
import { removePostFromCache } from '../../api/postsCache';
import type { ParticipantsListResult, Post } from '../../api/types';
import { composerErrorMessage } from '../feed/composerError';
import { DELETE_MARK, PostActionButton } from '../feed/PostActionButton';
import { POST_ACTION_ORDER } from '../feed/postActionOrder';
import { useFeedChannel } from '../feed/feedChannel';
import { useShownName } from '../../crypto/openedNames';

export function PostAdminActions({
  initiativeId,
  post,
  isMuted,
  canMute = true,
}: {
  initiativeId: string;
  post: Post;
  isMuted: boolean;
  canMute?: boolean;
}) {
  const { t } = useTranslation();
  const authorShown = useShownName(post.authorName, post.authorUsername, post.authorType === 'participant' ? (post.authorHandle ?? '') : null);
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const channel = useFeedChannel();
  const [confirming, setConfirming] = useState<null | 'delete' | 'mute'>(null);
  const [error, setError] = useState('');
  const onError = (err: unknown) => {
    setError(composerErrorMessage(t, err, 'organizerFeed.errorGeneric'));
    setConfirming(null);
  };

  function flipCanPost(canPost: boolean) {
    queryClient.setQueryData<ParticipantsListResult>(['participants', initiativeId], (old) =>
      old
        ? {
            ...old,
            participants: old.participants.map((p) =>
              p.handle === post.authorHandle ? { ...p, canPost } : p,
            ),
          }
        : old,
    );
  }

  // Delete sends the post's id and mute or unmute the author's public handle, a delete or a mute only
  // after a confirmation.
  const del = useMutation({
    mutationFn: () => deletePost(authFetch, post.id),
    onSuccess: () => {
      removePostFromCache(queryClient, initiativeId, post.id, channel);
      setConfirming(null);
      setError('');
    },
    onError,
  });

  const mute = useMutation({
    mutationFn: () => muteParticipant(authFetch, initiativeId, post.authorHandle!),
    onSuccess: () => {
      flipCanPost(false);
      setConfirming(null);
      setError('');
    },
    onError,
  });

  const unmute = useMutation({
    mutationFn: () => unmuteParticipant(authFetch, initiativeId, post.authorHandle!),
    onSuccess: () => {
      flipCanPost(true);
      setError('');
    },
    onError,
  });

  const busy = del.isPending || mute.isPending || unmute.isPending;
  const linkClass = 'bg-transparent border-none text-muted text-xs cursor-pointer hover:text-text px-0';

  if (confirming) {
    const run = () => (confirming === 'delete' ? del.mutate() : mute.mutate());
    return (
      <span className="flex items-center gap-2 text-xs">
        <span className="text-muted">
          {confirming === 'delete'
            ? t('organizerFeed.deleteConfirmPrompt')
            : t('organizerFeed.muteConfirmPrompt', { username: authorShown ?? post.authorHandle })}
        </span>
        <button type="button" onClick={run} disabled={busy} className="bg-transparent border-none text-red text-xs cursor-pointer px-0">
          {t('organizerFeed.confirmCta')}
        </button>
        <button type="button" onClick={() => setConfirming(null)} disabled={busy} className={linkClass}>
          {t('organizerFeed.cancelCta')}
        </button>
      </span>
    );
  }

  return (
    <span className="contents">
      {canMute &&
        post.authorType === 'participant' &&
        (isMuted ? (
          <PostActionButton
            action="mute"
            mark="micHand"
            fill="var(--mark-fill-slate)"
            label={t('organizerFeed.unmutePostCta')}
            tooltip={t('organizerFeed.unmutePostTooltip')}
            onClick={() => unmute.mutate()}
            disabled={busy}
          />
        ) : (
          <PostActionButton
            action="mute"
            mark="micHandOff"
            fill="var(--mark-fill-slate)"
            secondaryFill="var(--color-red)"
            label={t('organizerFeed.mutePostCta')}
            tooltip={t('organizerFeed.mutePostTooltip')}
            onClick={() => setConfirming('mute')}
          />
        ))}
      <PostActionButton
        {...DELETE_MARK}
        action="delete"
        label={t('organizerFeed.deletePostCta')}
        tooltip={t('organizerFeed.deletePostTooltip')}
        onClick={() => setConfirming('delete')}
      />
      {error && (
        <span role="alert" className={`${POST_ACTION_ORDER.error} text-danger-fg`}>
          {error}
        </span>
      )}
    </span>
  );
}
