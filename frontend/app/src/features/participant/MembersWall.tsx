// The members wall any member can open: one badge per member with their avatar. A name appears only for
// the organizers and for members with a post others can see in the general feed.
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Card } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { ParticipantBadge } from '../organizer/ParticipantBadge';
import { BadgeWriteTarget, LevelLegend, useLadderLevelMap } from '../ladder/ladderLevels';
import { useVerifiedHandles, VerifiedLegend } from '../verified/verified';
import { LeadEmblemLegend } from '../organizer/LeadEmblemLegend';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { getMembersKeepingWindow, getMembersPage } from '../../api/participants';
import { afterNextMark } from '../../api/rosterMark';
import { muteParticipant, unmuteParticipant } from '../../api/posts';
import type { MembersWallResult, VerificationMethod } from '../../api/types';
import { splitPart } from '../vouch/splitCount';
import { useWindowedCache, type MovedWindowMark } from '../../api/windowedPages';
import { shownName, useOpenedNames } from '../../crypto/openedNames';
import { CountsClock } from '../../components/CountsClock';

export function MembersWall({
  initiativeId,
  domain,
  method,
  codeChanged = false,
  moderation,
}: {
  initiativeId: string;
  domain: string;
  method: VerificationMethod;
  codeChanged?: boolean;
  moderation?: { mutedHandles: Set<string> };
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const levels = useLadderLevelMap();
  const verifiedHandles = useVerifiedHandles();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  // The server serves the wall and its count as of a fixed boundary a few minutes apart, so reading it
  // again and again does not reveal exact join times.
  const query = useQuery({
    queryKey: ['members', initiativeId],
    queryFn: () => getMembersKeepingWindow(queryClient, authFetch, initiativeId),
    refetchInterval: (q) => afterNextMark(q.state.data?.nextMarkInMs),
  });
  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const page = await getMembersPage(authFetch, initiativeId, cursor ?? undefined);
      return { rows: page.members, cursor: page.pagination?.cursor ?? null, hasMore: page.pagination?.hasMore ?? false };
    },
    [authFetch, initiativeId],
  );
  const write = useCallback(
    (next: { rows: MembersWallResult['members']; cursor: string | null; hasMore: boolean; moved: boolean }) => {
      queryClient.setQueryData<MembersWallResult & MovedWindowMark>(['members', initiativeId], (old) =>
        old ? { ...old, members: next.rows, pagination: { cursor: next.cursor, hasMore: next.hasMore }, windowMoved: next.moved } : old,
      );
    },
    [initiativeId, queryClient],
  );
  const w = useWindowedCache({
    rows: query.data?.members ?? [],
    nextCursor: query.data?.pagination?.cursor ?? null,
    hasMore: query.data?.pagination?.hasMore ?? false,
    fetchPage,
    write,
  });
  const loadError = w.error ? describeError(t, w.error, 'participantMembers.error') : '';

  if (query.isLoading) return <Card>{t('participantMembers.loadingMore')}</Card>;
  if (query.isError || !query.data) {
    return (
      <Card>
        <p role="alert" className="text-danger-fg text-sm">
          {describeError(t, query.error, 'participantMembers.error')}
        </p>
      </Card>
    );
  }

  // Only the reader's own tile is marked as theirs. A tile without a name carries no handle.
  const { members, total, split } = query.data;
  const part = splitPart(t, split, method);
  const noteKey =
    method === 'in_person'
      ? 'participantMembers.noteInPerson'
      : split
        ? 'participantMembers.noteCodeAlone'
        : 'participantMembers.note';

  return (
    <div>
      <Card className="mb-5">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div>
            <div className="font-display text-lg font-semibold mb-1">{t('participantMembers.heading')}</div>
            <p className="text-muted text-xs leading-relaxed">{t(noteKey)}</p>
          </div>
          <NoteMark
            name="groupHat"
            className="shrink-0"
            fill="var(--mark-neutral)"
            secondaryFill="var(--color-gold)"
            shadow="var(--mark-shadow)"
            {...cardMark('groupHat')}
          />
        </div>
      </Card>

      <div data-tutorial="wall">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-display text-base font-semibold">
          {split ? t('counts.peopleJoined', { count: total }) : t('participantMembers.count', { count: total })}
          {part && <span className="font-normal text-muted text-[14px]"> {part}</span>}
        </span>
        <CountsClock initiativeId={initiativeId} />
      </div>
      <LeadEmblemLegend emblems={members.filter((m) => m.isOrganizer || m.isCoOrganizer).map((m) => m.emblem)} />
      <LevelLegend />
      <VerifiedLegend />
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3 lg:grid-cols-4">
        {members.map((m, i) => {
          const muted = m.handle !== null && (moderation?.mutedHandles.has(m.handle) ?? false);
          const name = m.isOrganizer
            ? shownName(m.name, m.username, m.handle) || t('participantMembers.organizerLabel')
            : (shownName(m.name, m.username, m.handle) ?? t('participantMembers.anonymousName'));
          return (
            <div key={m.handle ?? `anon-${i}`} className="flex flex-col items-center">
          <BadgeWriteTarget handle={m.handle}>
          <ParticipantBadge
            username={m.mine ? t('participantMembers.mineName', { name }) : name}
            subtitle={
              m.isOrganizer
                ? t('participantMembers.organizerLabel')
                : m.isCoOrganizer
                  ? t('coOrganizer.roleLabel')
                  : ''
            }
            avatar={m.avatar}
            emblem={m.emblem}
            standing={m.isOrganizer ? 'organizer' : m.isCoOrganizer ? 'coOrganizer' : 'member'}
            domain={domain}
            muted={muted}
            level={m.handle ? (levels.get(m.handle)?.level ?? null) : null}
            verified={m.handle ? verifiedHandles.has(m.handle) : false}
          />
          </BadgeWriteTarget>
              {moderation && m.handle !== null && !m.isOrganizer && !m.isCoOrganizer && (
                <div className="mt-1 flex justify-center">
                  <WallMuteButton initiativeId={initiativeId} handle={m.handle} muted={muted} />
                </div>
              )}
            </div>
          );
        })}
        {members.length === 0 && <div className="text-muted text-sm col-span-full">{t(codeChanged ? 'participantMembers.emptyCodeChanged' : 'participantMembers.empty')}</div>}
      </div>
      </div>

      {(query.data.pagination?.hasMore || w.hasEarlier || w.trailTruncated) && (
        <div className="mt-5 flex flex-col items-center gap-2">
          {w.rowsAbove > 0 && (
            <p className="text-muted text-xs">{t('data.rowRange', { from: w.range.from, to: w.range.to })}</p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-2">
            {w.hasEarlier && (
              <button
                type="button"
                onClick={() => void w.loadEarlier()}
                disabled={w.loading !== null}
                className="font-body text-sm px-4 py-2 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
              >
                {w.loading === 'earlier' ? t('participantMembers.loadingMore') : t('participantMembers.loadEarlier')}
              </button>
            )}
            {w.trailTruncated && !w.hasEarlier && (
              <button
                type="button"
                onClick={() => void w.reset()}
                disabled={w.loading !== null}
                className="font-body text-sm px-4 py-2 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
              >
                {t('data.backToStart')}
              </button>
            )}
            {query.data.pagination?.hasMore && (
              <button
                type="button"
                onClick={() => void w.loadMore()}
                disabled={w.loading !== null}
                className="font-body text-sm px-4 py-2 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
              >
                {w.loading === 'more' ? t('participantMembers.loadingMore') : t('participantMembers.loadMore')}
              </button>
            )}
          </div>
          {loadError && (
            <p role="alert" className="text-danger-fg text-xs">
              {loadError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// For a co-organizer: mute or unmute a named member from the wall. Only the organizers are shown who is
// muted.
function WallMuteButton({
  initiativeId,
  handle,
  muted,
}: {
  initiativeId: string;
  handle: string;
  muted: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');

  const toggle = useMutation({
    mutationFn: () =>
      muted ? unmuteParticipant(authFetch, initiativeId, handle) : muteParticipant(authFetch, initiativeId, handle),
    onSuccess: () => {
      setError('');
      queryClient.setQueryData<{ mutedHandles: string[]; checkedInCount: number }>(
        ['lead-context', initiativeId],
        (old) =>
          old
            ? {
                ...old,
                mutedHandles: muted
                  ? old.mutedHandles.filter((h) => h !== handle)
                  : [...old.mutedHandles, handle],
              }
            : old,
      );
    },
    onError: (err) => setError(describeError(t, err, 'organizerParticipants.errorGeneric')),
  });

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => toggle.mutate()}
        disabled={toggle.isPending}
        className={`shrink-0 inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-body font-medium transition-colors cursor-pointer disabled:opacity-50 ${
          muted
            ? 'border-teal/50 bg-teal/10 text-teal hover:bg-teal/20'
            : 'border-red/50 bg-red/10 text-red hover:bg-red/20'
        }`}
      >
        {muted ? t('organizerParticipants.unmuteCta') : t('organizerParticipants.muteCta')}
      </button>
      {error && <span role="alert" className="text-danger-fg text-xs">{error}</span>}
    </span>
  );
}
