// Keeps the organizer's dashboard current from the live connection: new, edited and deleted posts, poll
// tallies, agreement counts, the check-in count and commitment counts. Each post goes to its own channel's
// list, so a room message never shows in the general feed.
import { useCallback, useState } from 'react';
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
import type { InitiativeSummary, Post, RealtimeEvent } from '../../api/types';

export function useOrganizerRealtime(initiativeId: string, accessToken: string | null, fetcher: Fetcher): number | null {
  const queryClient = useQueryClient();
  const [liveCheckedInCount, setLiveCheckedInCount] = useState<number | null>(null);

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

  return liveCheckedInCount;
}
