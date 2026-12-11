// Applies a member's live updates to the screen: new, edited and removed messages, agree counts, and the
// totals for strikes, meetings and pledges. Each message goes to the chat it belongs to.
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { catchUpAfterDrop, channelFetchers, teamChangedKeys, useRealtimeChannel } from '../../api/realtime';
import { askAgain, GROUP_SPREAD_MS } from '../../api/askAgain';
import { setVisibleTimeout } from '../../lib/visibleTimers';
import { lookForKeysNow } from '../e2ee/lookForKeys';
import type { Fetcher } from '../../api/client';
import {
  channelForAudience, prependPostIfNew,
  removePostFromCache,
  replacePostInCache,
  refreshHeldPost,
  restoreHeldPost,
  setAgreeCount,
  setOrganizerAgreed,
  FEED_CHANNELS,
} from '../../api/postsCache';
import type { InitiativeSummary, RealtimeEvent } from '../../api/types';

export function useParticipantRealtime(initiativeId: string, accessToken: string | null, fetcher: Fetcher): void {
  const queryClient = useQueryClient();

  // A member's connection is not sent an open poll's running tally, so a closed poll's result arrives by
  // asking again.
  const onEvent = useCallback(
    (event: RealtimeEvent) => {
      if (event.type === 'post_created') {
        askAgain(queryClient, ['read-markers', initiativeId], GROUP_SPREAD_MS);
        askAgain(queryClient, ['references'], GROUP_SPREAD_MS);
        prependPostIfNew(queryClient, initiativeId, event.post, channelForAudience(event.post.audience));
        if (event.post.strikeEvent || event.post.meetingEvent) askAgain(queryClient, ['participant-self'], GROUP_SPREAD_MS);
        if (event.post.documentRef) askAgain(queryClient, ['documents', initiativeId], GROUP_SPREAD_MS);
        if (event.post.audience === 'verified' && (event.post.automated || event.post.strikeEvent || event.post.meetingEvent || event.post.testEvent)) {
          askAgain(queryClient, ['verified-events', initiativeId], GROUP_SPREAD_MS);
        }
        if (event.post.automated || event.post.strikeEvent || event.post.meetingEvent || event.post.finalTotals) {
          askAgain(queryClient, ['initiative', initiativeId], GROUP_SPREAD_MS);
          if (event.post.finalTotals) askAgain(queryClient, ['participation', initiativeId], GROUP_SPREAD_MS);
        }
      } else if (event.type === 'post_updated') {
        for (const c of FEED_CHANNELS) replacePostInCache(queryClient, initiativeId, event.post, c);
      } else if (event.type === 'post_deleted') {
        for (const c of FEED_CHANNELS) removePostFromCache(queryClient, initiativeId, event.postId, c);
        askAgain(queryClient, ['post-deletions', initiativeId]);
      } else if (event.type === 'documents_changed') {
        askAgain(queryClient, ['documents', initiativeId], GROUP_SPREAD_MS);
        askAgain(queryClient, ['document', event.documentId]);
        askAgain(queryClient, ['document-suggestions', event.documentId]);
      } else if (event.type === 'group_keys_renewed') {
        setVisibleTimeout(lookForKeysNow, Math.floor(Math.random() * GROUP_SPREAD_MS));
      } else if (event.type === 'post_changed') {
        const c = channelForAudience(event.audience);
        setVisibleTimeout(() => void refreshHeldPost(queryClient, initiativeId, c, event, channelFetchers(fetcher, initiativeId, c).page), 0);
      } else if (event.type === 'post_restored') {
        const c = channelForAudience(event.audience);
        setVisibleTimeout(() => void restoreHeldPost(queryClient, initiativeId, c, event, channelFetchers(fetcher, initiativeId, c).page), 0);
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
        askAgain(queryClient, ['verified', initiativeId], GROUP_SPREAD_MS);
      } else if (event.type === 'self_changed') {
        askAgain(queryClient, ['participant-self']);
      } else if (event.type === 'team_changed') {
        for (const queryKey of teamChangedKeys(initiativeId)) {
          askAgain(queryClient, queryKey);
        }
      } else if (event.type === 'checkin_code_changed') {
        askAgain(queryClient, ['checkin-code', initiativeId]);
        askAgain(queryClient, ['verified-checkin-code', initiativeId]);
      }
    },
    [queryClient, initiativeId, fetcher],
  );

  const catchUp = useCallback(() => {
    catchUpAfterDrop(queryClient, initiativeId, fetcher);
  }, [queryClient, initiativeId, fetcher]);

  useRealtimeChannel(accessToken, onEvent, catchUp);
}
