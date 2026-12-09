// Applies a member's live updates to the screen: new, edited and removed messages, agree counts, and the
// totals for strikes, meetings and pledges. Each message goes to the chat it belongs to.
import { useCallback } from 'react';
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
import type { InitiativeSummary, RealtimeEvent } from '../../api/types';

export function useParticipantRealtime(initiativeId: string, accessToken: string | null): void {
  const queryClient = useQueryClient();

  // A member's connection is not sent an open poll's running tally, so a closed poll's result arrives by
  // asking again.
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
      } else if (event.type === 'post_agreement_updated') {
        for (const c of FEED_CHANNELS) setAgreeCount(queryClient, initiativeId, event.postId, event.count, c);
      } else if (event.type === 'post_organizer_agreement_updated') {
        for (const c of FEED_CHANNELS) setOrganizerAgreed(queryClient, initiativeId, event.postId, event.organizerAgreed, c);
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
}
