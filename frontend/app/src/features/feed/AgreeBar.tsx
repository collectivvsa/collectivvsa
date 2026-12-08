// A post's reactions: the agree count, which names no one, and the organizers' endorsement, one shared
// mark that any of the organizers may set on a member's post.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { NoteMark } from '../../components/noteMarks';
import { Tip } from '../../components/ui/Tip';
import { useAuth } from '../../auth/AuthContext';
import { agreePost, endorsePost, unagreePost, unendorsePost } from '../../api/posts';
import { setOrganizerAgreed, postsQueryKey } from '../../api/postsCache';
import type { Post } from '../../api/types';
import { useFeedChannel } from './feedChannel';

export function AgreeBar({
  initiativeId,
  post,
  canEndorse = false,
  canAgree,
}: {
  initiativeId: string;
  post: Post;
  canEndorse?: boolean;
  canAgree: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const channel = useFeedChannel();
  const count = post.agreeCount ?? 0;
  const iAgreed = post.iAgreed ?? false;
  const organizerAgreed = post.organizerAgreed ?? false;

  // Agreeing and endorsing send only the post's ID. A post by one of the organizers is never offered for
  // endorsement.
  const toggle = useMutation({
    mutationFn: () => (iAgreed ? unagreePost : agreePost)(authFetch, post.id),
    onSuccess: (result) => {
      queryClient.setQueryData<Post[]>(postsQueryKey(initiativeId, channel), (old) =>
        old?.map((p) =>
          p.id === post.id ? { ...p, agreeCount: result.count ?? count, iAgreed: result.iAgreed ?? false } : p,
        ),
      );
    },
  });

  const endorse = useMutation({
    mutationFn: () => (organizerAgreed ? unendorsePost : endorsePost)(authFetch, post.id),
    onSuccess: (result) => setOrganizerAgreed(queryClient, initiativeId, post.id, result.organizerAgreed ?? false, channel),
  });

  const marked = (on: boolean) => (on ? 'var(--color-gold)' : 'var(--note-paper, transparent)');
  const heart = (on: boolean) => (
    <NoteMark name="heart" className="mark-flip shrink-0" fill={marked(on)} shadow="var(--mark-shadow)" size={24} />
  );
  const star = (on: boolean) => (
    <NoteMark name="star" className="mark-flip shrink-0" fill={marked(on)} shadow="var(--mark-shadow)" size={20} />
  );
  const markButton = 'mark-lift inline-flex items-center gap-1 bg-transparent border-0 p-0.5 text-[11px] text-muted cursor-pointer';

  const participantTally =
    canAgree ? (
      <Tip
        pressToOpen
        onPress={() => toggle.mutate()}
        disabled={toggle.isPending}
        pressed={iAgreed}
        heading={t(iAgreed ? 'agree.agreedTooltip' : 'agree.agreeTooltip')}
        lines={[]}
        triggerLabel={t(iAgreed ? 'agree.agreedLabel' : 'agree.agreeLabel', { count })}
        triggerClassName={markButton}
        trigger={
          <>
            {heart(iAgreed)}
            <span aria-hidden="true" title={t('agree.readOnly', { count })}>
              {count}
            </span>
          </>
        }
      />
    ) : (
      <Tip
        triggerLabel={t('agree.readOnly', { count })}
        triggerTabIndex={-1}
        heading={t('agree.readOnly', { count })}
        lines={[]}
        triggerClassName="inline-flex items-center gap-1 p-0.5 text-muted text-[11px] cursor-help border-0 bg-transparent"
        trigger={
          <>
            {heart(false)}
            <span aria-hidden="true">{count}</span>
          </>
        }
      />
    );

  const authorIsLead = post.authorType === 'organizer' || post.authorIsCoOrganizer;

  let organizerEl: ReactNode = null;
  if (canEndorse && !authorIsLead) {
    organizerEl = (
      <Tip
        pressToOpen
        onPress={() => endorse.mutate()}
        disabled={endorse.isPending}
        pressed={organizerAgreed}
        heading={t(organizerAgreed ? 'agree.organizerAgreedTooltip' : 'agree.organizerAgreeTooltip')}
        lines={[]}
        triggerLabel={t(organizerAgreed ? 'agree.organizerAgreedTooltip' : 'agree.organizerAgreeTooltip')}
        triggerClassName={markButton}
        trigger={star(organizerAgreed)}
      />
    );
  } else if (organizerAgreed && !authorIsLead) {
    organizerEl = (
      <Tip
        triggerLabel={t('agree.organizerBadge')}
        triggerTabIndex={-1}
        heading={t('agree.organizerBadge')}
        lines={[]}
        triggerClassName="inline-flex items-center p-0.5 cursor-help border-0 bg-transparent"
        trigger={star(true)}
      />
    );
  }

  return (
    <div className="flex items-center gap-2 flex-wrap">
      {participantTally}
      {organizerEl}
    </div>
  );
}
