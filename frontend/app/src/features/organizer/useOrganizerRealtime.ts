// Keeps the organizer's dashboard current from the live connection: new, edited and deleted posts, poll
// tallies, agreement counts, the check-in count and commitment counts. Each post goes to its own channel's
// list, so a room message never shows in the general feed.
import { useCallback, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { catchUpKeys, useRealtimeChannel } from '../../api/realtime';
import {
  channelForAudience, prependPostIfNew,
  removePostFromCache,
  replacePostInCache,
  setAgreeCount,
  setOrganizerAgreed,
  FEED_CHANNELS,
} from '../../api/postsCache';
import type { InitiativeSummary, Post, RealtimeEvent } from '../../api/types';

export function useOrganizerRealtime(initiativeId: string, accessToken: string | null): number | null {
  const queryClient = useQueryClient();
  const [liveCheckedInCount, setLiveCheckedInCount] = useState<number | null>(null);

  const onEvent = useCallback(
    (event: RealtimeEvent) => {
      if (event.type === 'post_created') {
        void queryClient.invalidateQueries({ queryKey: ['read-markers', initiativeId] });
        void queryClient.invalidateQueries({ queryKey: ['references'] });
        prependPostIfNew(queryClient, initiativeId, event.post, channelForAudience(event.post.audience));
        if (event.post.strikeEvent || event.post.meetingEvent) void queryClient.invalidateQueries({ queryKey: ['participant-self'] });
        if (event.post.documentRef) void queryClient.invalidateQueries({ queryKey: ['documents', initiativeId] });
        if (event.post.audience === 'verified' && (event.post.automated || event.post.strikeEvent || event.post.meetingEvent || event.post.testEvent)) {
          void queryClient.invalidateQueries({ queryKey: ['verified-events', initiativeId] });
        }
        if (event.post.automated || event.post.strikeEvent || event.post.meetingEvent || event.post.finalTotals) {
          queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
          if (event.post.finalTotals) queryClient.invalidateQueries({ queryKey: ['participation', initiativeId] });
        }
      } else if (event.type === 'post_updated') {
        for (const c of FEED_CHANNELS) replacePostInCache(queryClient, initiativeId, event.post, c);
      } else if (event.type === 'post_deleted') {
        for (const c of FEED_CHANNELS) removePostFromCache(queryClient, initiativeId, event.postId, c);
        void queryClient.invalidateQueries({ queryKey: ['post-deletions', initiativeId] });
      } else if (event.type === 'poll_tally_updated') {
        queryClient.setQueryData<Post[]>(['posts', initiativeId], (old) =>
          old?.map((post) => (post.id === event.postId ? { ...post, tally: event.tally, ...(event.responded === undefined ? {} : { responded: event.responded }) } : post)),
        );
      } else if (event.type === 'post_agreement_updated') {
        for (const c of FEED_CHANNELS) setAgreeCount(queryClient, initiativeId, event.postId, event.count, c);
      } else if (event.type === 'post_organizer_agreement_updated') {
        for (const c of FEED_CHANNELS) setOrganizerAgreed(queryClient, initiativeId, event.postId, event.organizerAgreed, c);
      } else if (event.type === 'checkin_count_updated') {
        setLiveCheckedInCount(event.checkedInCount);
      } else if (event.type === 'strike_commitment_updated') {
        queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
          old ? { ...old, strikeCommitmentCount: event.count } : old,
        );
      } else if (event.type === 'meeting_commitment_updated') {
        queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
          old ? { ...old, meetingCommitmentCount: event.count } : old,
        );
      } else if (event.type === 'pledge_commitment_updated') {
        queryClient.setQueryData<InitiativeSummary>(['initiative', initiativeId], (old) =>
          old ? { ...old, pledgeCount: event.count } : old,
        );
      } else if (event.type === 'verified_changed') {
        void queryClient.invalidateQueries({ queryKey: ['verified', initiativeId] });
      } else if (event.type === 'self_changed') {
        void queryClient.invalidateQueries({ queryKey: ['participant-self'] });
      } else if (event.type === 'team_changed') {
        for (const queryKey of [['co-organizer-outcomes', initiativeId], ['lead-names', initiativeId], ['participants', initiativeId], ['lead-context', initiativeId]]) {
          void queryClient.invalidateQueries({ queryKey });
        }
      } else if (event.type === 'checkin_code_changed') {
        void queryClient.invalidateQueries({ queryKey: ['checkin-code', initiativeId] });
        void queryClient.invalidateQueries({ queryKey: ['verified-checkin-code', initiativeId] });
      }
    },
    [queryClient, initiativeId],
  );

  const catchUp = useCallback(() => {
    for (const queryKey of catchUpKeys(initiativeId)) void queryClient.refetchQueries({ queryKey, type: 'active' });
  }, [queryClient, initiativeId]);

  useRealtimeChannel(accessToken, onEvent, catchUp);

  return liveCheckedInCount;
}
