// The Roster tab, for the organizer alone: member counts (all, new in the last day and week, how many
// chose notifications) and a badge per member with their name, a rough join time and the marks the
// organizer may see.
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { getParticipantsPage, inviteCoOrganizer, revokeCoOrganizer } from '../../api/participants';
import { muteParticipant, unmuteParticipant } from '../../api/posts';
import { ParticipantBadge } from './ParticipantBadge';
import { BadgeWriteTarget, LevelLegend, useLadderLevelMap } from '../ladder/ladderLevels';
import { useVerifiedHandles, VerifiedLegend } from '../verified/verified';
import { LeadEmblemLegend } from './LeadEmblemLegend';
import type { CoOrganizerState, InitiativeSummary, ParticipantsListResult } from '../../api/types';
import { invalidateAllChannels } from '../../api/postsCache';
import { useWindowedCache, type MovedWindowMark } from '../../api/windowedPages';
import { RosterFileCard } from '../roster/RosterFileCard';
import { CountsClock } from '../../components/CountsClock';
import { shownName, useOpenedNames } from '../../crypto/openedNames';
import { useActiveTheme } from '../../themes/store';

const BUCKET_LABEL_KEY: Record<string, string> = {
  today: 'organizerParticipants.bucketToday',
  this_week: 'organizerParticipants.bucketThisWeek',
  this_month: 'organizerParticipants.bucketThisMonth',
  earlier: 'organizerParticipants.bucketEarlier',
};

// The list arrives a page at a time and only a bounded window of it is kept. The server answers as of a
// recent fixed boundary, so repeated reads do not show exact join times. No contact details reach this
// screen.
export function Participants({
  initiativeId,
  data,
  domain,
}: {
  initiativeId: string;
  data: ParticipantsListResult;
  domain: string;
}) {
  const { t } = useTranslation();
  const { badgeTab } = useActiveTheme();
  useOpenedNames();
  const levels = useLadderLevelMap();
  const verifiedHandles = useVerifiedHandles();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const { participants, summary } = data;
  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const page = await getParticipantsPage(authFetch, initiativeId, cursor ?? undefined);
      return { rows: page.participants, cursor: page.pagination?.cursor ?? null, hasMore: page.pagination?.hasMore ?? false };
    },
    [authFetch, initiativeId],
  );
  const write = useCallback(
    (next: { rows: ParticipantsListResult['participants']; cursor: string | null; hasMore: boolean; moved: boolean }) => {
      queryClient.setQueryData<ParticipantsListResult & MovedWindowMark>(['participants', initiativeId], (old) =>
        old ? { ...old, participants: next.rows, pagination: { cursor: next.cursor, hasMore: next.hasMore }, windowMoved: next.moved } : old,
      );
    },
    [initiativeId, queryClient],
  );
  const w = useWindowedCache({
    rows: data.participants,
    nextCursor: data.pagination?.cursor ?? null,
    hasMore: data.pagination?.hasMore ?? false,
    fetchPage,
    write,
  });
  const loadError = w.error ? describeError(t, w.error, 'organizerParticipants.errorGeneric') : '';

  return (
    <div>
      <Card className="mb-5">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div>
            <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <div data-testid="roster-counts" className="flex grow flex-wrap gap-x-4 gap-y-3">
                <Stat label={t('organizerParticipants.totalLabel')} value={summary.totalParticipants} />
                <Stat label={t('organizerParticipants.newLast24hLabel')} value={summary.newLast24h} />
                <Stat label={t('organizerParticipants.newLast7dLabel')} value={summary.newLast7d} />
              </div>
              <CountsClock initiativeId={initiativeId} />
            </div>
            <p className="text-muted text-xs">
              {t('organizerParticipants.notifyOptInSummary', {
                optedIn: summary.notifyOptIn.email + summary.notifyOptIn.phone,
                total: summary.totalParticipants,
              })}
            </p>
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
        {summary.unusualJoinActivity && (
          <div role="status" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 mt-3 text-sm">
            {t('organizerParticipants.unusualJoinActivity')}
          </div>
        )}
      </Card>

      <RosterFileCard initiativeId={initiativeId} />

      <div id="participants-list" className="scroll-mt-4">
        <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-display text-base font-semibold">
            {t('organizerParticipants.listHeading', { count: participants.length })}
          </span>
          <CountsClock initiativeId={initiativeId} />
        </div>
        <p className="text-muted text-xs mb-4">{t('organizerParticipants.chatAccessNote')}</p>
        <LeadEmblemLegend emblems={participants.filter((p) => p.isOrganizer || p.coOrganizerState === 'accepted').map((p) => p.emblem)} />
        <LevelLegend />
        <VerifiedLegend />

        <div data-tutorial="roster" className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-4">
          {participants.map((p) => (
            <div key={p.handle} className="flex flex-col items-center">
              <BadgeWriteTarget handle={p.handle}>
              <ParticipantBadge
                username={
                  p.isOrganizer
                    ? shownName(p.name, p.username, p.handle) || t('avatar.organizerRole')
                    : (shownName(p.name, p.username, p.handle) ?? t('organizerParticipants.noDisplayName'))
                }
                subtitle={
                  p.isOrganizer
                    ? t('organizerParticipants.selfSection')
                    : p.coOrganizerState === 'accepted'
                      ? t('coOrganizer.roleLabel')
                      : t('organizerParticipants.joinedWhen', { when: t(BUCKET_LABEL_KEY[p.joinedAtBucket]) })
                }
                avatar={p.avatar}
                emblem={p.emblem}
                standing={p.isOrganizer ? 'organizer' : p.coOrganizerState === 'accepted' ? 'coOrganizer' : 'member'}
                domain={domain}
                muted={!p.canPost}
                level={levels.get(p.handle)?.level ?? null}
                verified={verifiedHandles.has(p.handle)}
              />
              </BadgeWriteTarget>
              {!p.isOrganizer && (
                <div
                  data-testid="badge-tab"
                  style={badgeTab}
                  className="flex flex-wrap justify-center gap-1.5 rounded-b-md border border-t-0 border-border px-1.5 pb-0.5"
                >
                  {p.coOrganizerState !== 'accepted' && (
                    <ChatAccessButton initiativeId={initiativeId} handle={p.handle} canPost={p.canPost} />
                  )}
                  <CoOrganizerButton initiativeId={initiativeId} handle={p.handle} state={p.coOrganizerState} />
                </div>
              )}
            </div>
          ))}
          {participants.length === 0 && <div className="text-muted text-sm col-span-full">{t('organizerParticipants.empty')}</div>}
        </div>

        {(data.pagination?.hasMore || w.hasEarlier || w.trailTruncated) && (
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
                  {w.loading === 'earlier' ? t('organizerParticipants.loadingMore') : t('organizerParticipants.loadEarlier')}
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
              {data.pagination?.hasMore && (
                <button
                  type="button"
                  onClick={() => void w.loadMore()}
                  disabled={w.loading !== null}
                  className="font-body text-sm px-4 py-2 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
                >
                  {w.loading === 'more' ? t('organizerParticipants.loadingMore') : t('organizerParticipants.loadMore')}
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
    </div>
  );
}

// Mute and unmute send the member's public handle.
function ChatAccessButton({
  initiativeId,
  handle,
  canPost,
}: {
  initiativeId: string;
  handle: string;
  canPost: boolean;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');

  const toggle = useMutation({
    mutationFn: () =>
      canPost ? muteParticipant(authFetch, initiativeId, handle) : unmuteParticipant(authFetch, initiativeId, handle),
    onSuccess: () => {
      setError('');
      queryClient.setQueryData<ParticipantsListResult>(['participants', initiativeId], (old) =>
        old
          ? { ...old, participants: old.participants.map((p) => (p.handle === handle ? { ...p, canPost: !canPost } : p)) }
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
        title={canPost ? t('organizerParticipants.muteCta') : t('organizerParticipants.unmuteCta')}
        aria-label={canPost ? t('organizerParticipants.muteCta') : t('organizerParticipants.unmuteCta')}
        className="mark-lift shrink-0 inline-flex items-center border-0 bg-transparent p-0.5 cursor-pointer disabled:opacity-50"
      >
        <NoteMark
          name={canPost ? 'micHandOff' : 'micHand'}
          className="mark-lit shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-red)"
          shadow="var(--mark-shadow)"
          size={42}
        />
      </button>
      {error && <span role="alert" className="text-danger-fg text-xs">{error}</span>}
    </span>
  );
}

// Inviting a member to co-organize, or ending a co-organizer's role, sends their public handle after a
// confirmation. An invitation waits for the member's answer.
function CoOrganizerButton({
  initiativeId,
  handle,
  state,
}: {
  initiativeId: string;
  handle: string;
  state: CoOrganizerState;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  const isLead = state === 'accepted';
  const isPending = state === 'pending';

  const act = useMutation<{ handle: string; state: CoOrganizerState }>({
    mutationFn: () =>
      isLead ? revokeCoOrganizer(authFetch, initiativeId, handle) : inviteCoOrganizer(authFetch, initiativeId, handle),
    onSuccess: (result) => {
      setError('');
      setConfirming(false);
      queryClient.setQueryData<ParticipantsListResult>(['participants', initiativeId], (old) =>
        old
          ? {
              ...old,
              participants: old.participants.map((p) =>
                p.handle === handle ? { ...p, coOrganizerState: result.state } : p,
              ),
            }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['members', initiativeId] });
      invalidateAllChannels(queryClient, initiativeId);
      void queryClient.invalidateQueries({ queryKey: ['participants', initiativeId] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'invitee_not_confirmed') {
        const method = queryClient.getQueryData<InitiativeSummary>(['initiative', initiativeId])?.verificationMethod;
        setError(t(method === 'in_person' ? 'coOrganizer.inviteNeedsVouch' : 'coOrganizer.inviteNeedsVerify'));
        return;
      }
      setError(describeError(t, err, 'organizerParticipants.errorGeneric'));
    },
  });

  if (isPending) {
    return (
      <span className="shrink-0 inline-flex items-center rounded border border-border px-2 py-0.5 text-[11px] font-body text-muted">
        {t('coOrganizer.pendingChip')}
      </span>
    );
  }

  if (confirming) {
    return (
      <span className="inline-flex flex-col items-center gap-1">
        <span className="text-muted text-[11px] text-center max-w-[13rem]">
          {isLead ? t('coOrganizer.confirmRevoke') : t('coOrganizer.confirmPromote')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => act.mutate()}
            disabled={act.isPending}
            className="shrink-0 inline-flex items-center rounded border border-teal/50 bg-teal/10 px-2 py-0.5 text-[11px] font-body font-medium text-teal hover:bg-teal/20 cursor-pointer disabled:opacity-50"
          >
            {t('coOrganizer.confirmCta')}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="shrink-0 inline-flex items-center rounded border border-border px-2 py-0.5 text-[11px] font-body text-muted hover:text-text cursor-pointer"
          >
            {t('coOrganizer.cancelCta')}
          </button>
        </span>
        {error && <span role="alert" className="text-danger-fg text-xs">{error}</span>}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => setConfirming(true)}
        title={isLead ? t('coOrganizer.revokeCta') : t('coOrganizer.promoteCta')}
        aria-label={isLead ? t('coOrganizer.revokeCta') : t('coOrganizer.promoteCta')}
        className="mark-lift shrink-0 inline-flex items-center border-0 bg-transparent p-0.5 cursor-pointer"
      >
        <NoteMark
          name="userStarHat"
          className="mark-lit shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          tertiaryFill={isLead ? 'var(--color-gold)' : 'var(--mark-neutral)'}
          quaternaryFill={isLead ? 'var(--mark-gold-deep)' : 'var(--color-surface)'}
          shadow="var(--mark-shadow)"
          size={42}
        />
      </button>
      {error && <span role="alert" className="text-danger-fg text-xs">{error}</span>}
    </span>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="min-w-min flex-1">
      <div className="font-display text-xl font-semibold">{value}</div>
      <div className="text-muted text-[11px] uppercase tracking-wide sm:whitespace-nowrap">{label}</div>
    </div>
  );
}
