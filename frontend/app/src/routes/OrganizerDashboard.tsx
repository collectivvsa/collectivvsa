// The main organizer's dashboard for one group: the feed and the organizers' room, union tools, documents,
// the roster, the Data tab, the Contact tab, settings, and the Manage tab with the flyer, joining settings,
// handover and closing.
import { useCallback, useEffect, useState } from 'react';
import { useHoldPlaceBelow } from './useHoldPlaceBelow';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TabPanel, Tabs } from '../components/ui';
import { useAnchor, useAnchorReset } from '../features/chat/anchorMode';
import { InitiativeState } from '../components/InitiativeState';
import { PrivacyLink } from '../components/PrivacyLink';
import { SelfBadge } from '../components/SelfBadge';
import { JoinedCount } from '../components/JoinedCount';
import { NoteMark } from '../components/noteMarks';
import { AutoDeleteNotice } from '../components/AutoDeleteNotice';
import { NextUpdate } from '../components/NextUpdate';
import { useCountsRefresh } from '../api/countsRefresh';
import { useAuth } from '../auth/AuthContext';
import { workplaceText } from '../features/vouch/workplace';
import { VouchCard } from '../features/vouch/VouchCard';
import { confirmedPledges, splitPart } from '../features/vouch/splitCount';
import { fetchNewestPage } from '../api/postsCache';
import { getInitiative, getOrganizerNotifyPreference, updateOrganizerNotifyPreference } from '../api/initiatives';
import { OrganizerRecoveryCodeSetting } from '../features/organizer/OrganizerRecoveryCodeSetting';
import { ReissueNotice } from '../features/organizer/ReissueNotice';
import { ReturnRequestsNotice } from '../features/organizer/ReturnRequestsNotice';
import { getParticipantsKeepingWindow, getSelf } from '../api/participants';
import { afterNextMark } from '../api/rosterMark';
import { summaryGone, summaryPoll } from '../api/initiativePoll';
import { isSittingOrganizerPost, listPosts } from '../api/posts';
import { listOpenedDocuments } from '../features/documents/sealedDocuments';
import { Feed } from '../features/organizer/Feed';
import { FeedLoadError } from '../features/feed/FeedLoadError';
import { LeadChannels } from '../features/organizer/LeadChannels';
import { useRoomFeed } from '../features/organizer/useRoomFeed';
import { useFeedPagination } from '../features/feed/useFeedPagination';
import { useInitiativeReadMarkers } from '../features/feed/useInitiativeReadMarkers';
import { Participants } from '../features/organizer/Participants';
import { CoOrganizerOutcomes } from '../features/organizer/CoOrganizerOutcomes';
import { Checkin } from '../features/organizer/Checkin';
import { Checkin as MemberCheckin } from '../features/participant/Checkin';
import { Manage } from '../features/organizer/Manage';
import { HandoverCard } from '../features/organizer/HandoverCard';
import { EmailBlocklist } from '../features/organizer/EmailBlocklist';
import { JoiningSettings } from '../features/vouch/JoiningSettings';
import { PaperToolsCard } from '../features/paperTools/PaperToolsCard';
import { ParticipationCard } from '../features/participation/ParticipationCard';
import { WorkforceCard } from '../features/workforce/WorkforceCard';
import { LadderCard } from '../features/ladder/LadderCard';
import { TeamThreadOpener, type TeamThreadFocus } from '../features/teamThread/teamThreadOpener';
import { ShowPostProvider, usePostFocus } from '../features/feed/postFocus';
import { AnnouncementLinksProvider, type AnnouncementTarget } from '../features/feed/announcementLinks';
import { AreasCard, CoverageCard } from '../features/areas/AreasCards';
import { StandingCard } from '../features/standing/StandingCard';
import { TrustCard } from '../features/trust/TrustCard';
import { RosterSections } from '../features/roster/RosterSections';
import { LadderLevelsProvider } from '../features/ladder/ladderLevels';
import { useReadsVerifiedChat, VerifiedProvider } from '../features/verified/verified';
import { VerifiedEventsCards } from '../features/verified/VerifiedEventsCards';
import { MajorityTestCard } from '../features/majorityTest/MajorityTestCard';
import { EventStack, StackItem } from '../features/eventStack/eventStack';
import { isEventWindowOpen } from '../features/eventOver';
import { Flyer } from '../features/organizer/Flyer';
import { AvatarSetting } from '../features/organizer/AvatarSetting';
import { CommitteeProgress } from '../features/committee/CommitteeProgress';
import { PledgeSupport } from '../features/participant/PledgeSupport';
import { CommitToStrike } from '../features/participant/CommitToStrike';
import { CommitToMeeting } from '../features/participant/CommitToMeeting';
import { committeeState } from '../features/committee/constants';
import { UnionTab } from '../features/union/UnionTab';
import { OrganizerNotificationSetting } from '../features/organizer/OrganizerNotificationSetting';
import { NotifyLanguageOffer } from '../features/notify/NotifyLanguageOffer';
import { PushToggle } from '../features/push/PushToggle';
import { InstallSetting } from '../pwa/InstallSetting';
import { AppearanceSetting } from '../components/AppearanceSetting';
import { ThemeSetting } from '../components/ThemeSetting';
import { LanguageSetting } from '../components/LanguageSetting';
import { DataTab } from '../features/data/DataTab';
import { DocumentsTab } from '../features/documents/DocumentsTab';
import { SupportTab } from '../features/support/SupportTab';
import { SupportChannels, contactUsHasSections, professionalSection } from '../features/support/SupportChannels';
import { useReportThreadList } from '../features/support/reportThreadsQuery';
import { ReportThreads } from '../features/support/ReportThreads';
import { BroadcastBanner } from '../features/broadcasts/BroadcastBanner';
import { MutedBanner } from '../features/moderation/MutedBanner';
import { FrozenBanner } from '../features/moderation/FrozenBanner';
import { SiteFooter } from '../components/SiteFooter';
import { SupportTheTeam } from '../components/SupportTheTeam';
import { OrganizerGuide, type GuideStep } from '../features/organizer/OrganizerGuide';
import { InviteCard } from '../features/organizer/InviteCard';
import { useInviteCode } from '../features/organizer/useJoinQr';
import { EditInitiativeDescription, InitiativeDescriptionText } from '../features/organizer/EditInitiativeDescription';
import { StrikeCard } from '../features/strike/StrikeCard';
import { ON_RECORD, useShownName } from '../crypto/openedNames';
import { useMyName } from '../features/e2ee/useMyName';
import { StrikeShifts } from '../features/strike/StrikeShifts';
import { DisplaySettingsSync } from '../display/DisplaySettingsSync';
import { GroupKeySync } from '../features/e2ee/GroupKeySync';
import { RoomKeyNudge } from '../features/e2ee/RoomKeyNudge';
import { MeetingReminders } from '../features/teamThread/MeetingReminders';
import type { RoomKeyFocus } from '../features/e2ee/RoomKeyPanel';
import { KnownKeysSync } from '../features/e2ee/KnownKeysSync';
import { SealedUsernameSync } from '../features/e2ee/SealedUsernameSync';
import { OrganizerNameSealCard } from '../features/e2ee/OrganizerNameSealCard';
import { OwnBookmarkSealing } from '../features/e2ee/OwnBookmarkSealing';
import { BlocklistLabelSealing, OwnLabelSealing } from '../features/e2ee/LabelSealing';
import { HistorySealing } from '../features/e2ee/HistorySealing';
import { KeyWordsSetting } from '../features/e2ee/KeyWordsSetting';
import { TeamCheckWordsSetting } from '../features/e2ee/TeamKeySync';
import { StrikeControls } from '../features/strike/StrikeControls';
import { MeetingCard } from '../features/meeting/MeetingCard';
import { MeetingControls } from '../features/meeting/MeetingControls';
import { useOrganizerRealtime } from '../features/organizer/useOrganizerRealtime';
import type { Post } from '../api/types';

type Tab = 'feed' | 'union' | 'documents' | 'participants' | 'data' | 'support' | 'settings' | 'manage';

export default function OrganizerDashboard() {
  const { t } = useTranslation();
  const { code } = useParams<{ code: string }>();
  const initiativeId = code!;
  const { session, authFetch } = useAuth();
  const [tab, setTab] = useState<Tab>('feed');

  const [teamFocus, setTeamFocus] = useState<TeamThreadFocus | null>(null);
  const openTeamThread = useCallback((member: { handle: string; name: string }) => {
    setTab('feed');
    setTeamFocus((prev) => ({ ...member, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);
  const openFeed = useCallback(() => setTab('feed'), []);
  const postFocus = usePostFocus(openFeed);
  const { pageRef, stripRef } = useHoldPlaceBelow();
  useAnchorReset(tab === 'feed' || tab === 'support');

  const [nav, setNav] = useState<{ tab: Tab; feedFocus?: 'chat' | 'update' | 'poll' | 'meeting' | 'strike' | 'test'; section?: 'flyer' | 'close' | 'describe' | 'blocklist' | 'ladder' | 'areas'; channel?: 'members' | 'verified'; nonce: number } | null>(null);
  const [participantsFocusNonce, setParticipantsFocusNonce] = useState(0);
  const [identityFocusNonce, setIdentityFocusNonce] = useState(0);
  const [unionHandoffNonce, setUnionHandoffNonce] = useState(0);
  const [supportFocusNonce, setSupportFocusNonce] = useState(0);
  const [documentsFocus, setDocumentsFocus] = useState<{ id: string; nonce: number } | null>(null);
  const openDocuments = (id: string) => {
    setTab('documents');
    setDocumentsFocus((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
  };
  const [documentsResetNonce, setDocumentsResetNonce] = useState(0);
  const [presentCards, setPresentCards] = useState<ReadonlySet<string>>(() => new Set());
  const [cardReveal, setCardReveal] = useState<{ id: string; nonce: number } | null>(null);
  const { anchored, setAnchored } = useAnchor();
  const showAnnounced = (target: AnnouncementTarget) => {
    if (target === 'drive') {
      handleGuide('union');
      return;
    }
    if (anchored) setAnchored(false);
    setCardReveal((prev) => ({ id: target, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  function handleGuide(step: GuideStep) {
    const target: Record<GuideStep, { tab: Tab; feedFocus?: 'chat' | 'update' | 'poll' | 'meeting' | 'strike' | 'test'; section?: 'flyer' | 'close' | 'describe' | 'blocklist' | 'ladder' | 'areas'; channel?: 'members' | 'verified' }> = {
      identity: { tab: 'settings' },
      describe: { tab, section: 'describe' },
      blocklist: { tab: 'manage', section: 'blocklist' },
      flyer: { tab: 'manage', section: 'flyer' },
      engage: { tab: 'feed', feedFocus: 'chat' },
      update: { tab: 'feed', feedFocus: 'update' },
      poll: { tab: 'feed', feedFocus: 'poll' },
      documents: { tab: 'documents' },
      coorg: { tab: 'participants' },
      conversations: { tab: 'feed', channel: 'members' },
      verified: { tab: 'feed', channel: 'verified' },
      ladder: { tab: 'participants', section: 'ladder' },
      coverage: { tab: 'manage', section: 'areas' },
      test: { tab: 'feed', feedFocus: 'test' },
      strike: { tab: 'feed', feedFocus: 'strike' },
      meeting: { tab: 'feed', feedFocus: 'meeting' },
      union: { tab: 'union' },
      close: { tab: 'manage', section: 'close' },
    };
    const next = target[step];
    if (next.tab === 'documents') {
      setDocumentsFocus(null);
      setDocumentsResetNonce((n) => n + 1);
    }
    setTab(next.tab);
    if (step === 'coorg') setParticipantsFocusNonce((n) => n + 1);
    if (step === 'identity') setIdentityFocusNonce((n) => n + 1);
    setNav((prev) => ({ ...next, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  useEffect(() => {
    if (!nav) return;
    let id: string | null = null;
    if (nav.section === 'describe') id = 'guide-describe';
    else if (nav.section === 'blocklist') id = 'guide-blocklist';
    else if (nav.section === 'areas') id = 'guide-areas';
    else if (nav.tab === 'manage' && nav.section) id = nav.section === 'flyer' ? 'guide-flyer' : 'guide-close';
    else if (nav.tab === 'union') id = 'guide-union';
    else if (nav.tab === 'documents') id = 'guide-documents';
    if (!id) return;
    const target = id;
    requestAnimationFrame(() => {
      try {
        document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [nav]);

  useEffect(() => {
    if (participantsFocusNonce === 0 || tab !== 'participants') return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('participants-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [participantsFocusNonce, tab]);

  useEffect(() => {
    if (identityFocusNonce === 0 || tab !== 'settings') return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('identity-setting')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [identityFocusNonce, tab]);

  useEffect(() => {
    if (unionHandoffNonce === 0 || tab !== 'union') return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('union-handoff')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [unionHandoffNonce, tab]);

  useEffect(() => {
    if (supportFocusNonce === 0 || tab !== 'support') return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('support-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [supportFocusNonce, tab]);

  useEffect(() => {
    if (!documentsFocus || tab !== 'documents') return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('tabpanel-documents')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [documentsFocus, tab]);

  const [roomKeyFocus, setRoomKeyFocus] = useState<RoomKeyFocus | null>(null);
  const openRoomKey = (step: { kind: 'compare' } | { kind: 'give'; handle: string }) => {
    setTab('feed');
    setRoomKeyFocus({ ...step, nonce: Date.now() });
  };
  const [settingsFocusNonce, setSettingsFocusNonce] = useState(0);
  useEffect(() => {
    if (settingsFocusNonce === 0 || tab !== 'settings') return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('tabpanel-settings')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [settingsFocusNonce, tab]);

  const queryClient = useQueryClient();
  const notifyQuery = useQuery({
    queryKey: ['organizer-notify', initiativeId],
    queryFn: () => getOrganizerNotifyPreference(authFetch, initiativeId),
  });
  const saveNotifyLanguage = async (language: string) => {
    const result = await updateOrganizerNotifyPreference(authFetch, initiativeId, { notifyLang: language });
    queryClient.setQueryData(['organizer-notify', initiativeId], result);
    return result;
  };
  const initiativeQuery = useQuery({
    queryKey: ['initiative', initiativeId],
    queryFn: () => getInitiative(initiativeId, authFetch),
    refetchInterval: summaryPoll,
  });
  const inviteCode = useInviteCode(initiativeId, initiativeQuery.data?.inviteCodeChanged === true);
  const groupGone = summaryGone(initiativeQuery);
  useOrganizerRealtime(initiativeId, groupGone ? null : (session?.accessToken ?? null), authFetch);
  const refreshCounts = useCountsRefresh(initiativeId);
  const postsQuery = useQuery({
    queryKey: ['posts', initiativeId],
    queryFn: () => fetchNewestPage(queryClient, initiativeId, 'feed', () => listPosts(authFetch, initiativeId)),
  });
  const participantsQuery = useQuery({
    queryKey: ['participants', initiativeId],
    queryFn: () => getParticipantsKeepingWindow(queryClient, authFetch, initiativeId),
    refetchInterval: (q) => afterNextMark(q.state.data?.nextMarkInMs),
  });
  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });
  const mySelfName = useMyName(selfQuery.data, initiativeId);
  const summaryName = useShownName(initiativeQuery.data?.organizerName, initiativeQuery.data?.organizerUsername ?? null, ON_RECORD);
  const myName = mySelfName ?? summaryName;
  // While a policy acceptance is owed, only the Data, Settings, Manage and Contact tabs are offered.
  // The server applies its own refusal to other writes.
  const mustAcceptPolicy = selfQuery.data?.policy?.mustAccept === true;
  const WIND_DOWN_TABS: Tab[] = ['data', 'settings', 'manage', 'support'];
  const tabAllowed = (key: Tab) => !mustAcceptPolicy || WIND_DOWN_TABS.includes(key);
  const activeTab: Tab = tabAllowed(tab) ? tab : 'data';

  const documentsQuery = useQuery({ queryKey: ['documents', initiativeId], queryFn: () => listOpenedDocuments(authFetch, initiativeId) });
  const documentsUnread = (documentsQuery.data ?? []).reduce((n, d) => n + (d.openSuggestionCount ?? 0), 0);
  const feedPagination = useFeedPagination(initiativeId);

  // Unread counts come from read marks kept on the server for this account, with a copy in this browser's
  // local storage that sign-out removes.
  const markers = useInitiativeReadMarkers(initiativeId);
  const isMyRoomPost = (p: Post) => isSittingOrganizerPost(p);
  const room = useRoomFeed(initiativeId, true, markers.room);
  const readsVerified = useReadsVerifiedChat(initiativeId, true);
  const verifiedChat = useRoomFeed(initiativeId, readsVerified, markers.verified, 'verified');

  const feedUnread = markers.feed.unread;
  const professional = professionalSection(initiativeQuery.data?.professionalOrganizers, mustAcceptPolicy);
  const supportUnread =
    markers.support.unread + markers.reportThreads.unread + (professional === 'open' ? markers.professional.unread : 0);

  const hasReportThreads = (useReportThreadList(activeTab === 'support').data?.threads?.length ?? 0) > 0;

  if (initiativeQuery.isLoading) {
    return <Card>{t('organizerDashboard.loading')}</Card>;
  }
  if (!initiativeQuery.data) {
    return <Card>{t('verifyAndJoin.notFound')}</Card>;
  }
  const initiative = initiativeQuery.data;

  const notifyOptedIn = participantsQuery.data
    ? participantsQuery.data.summary.notifyOptIn.email + participantsQuery.data.summary.notifyOptIn.phone
    : null;
  const strikeStarted = Boolean(initiative.strikeDate && Date.now() >= new Date(initiative.strikeDate).getTime());
  const meetingStarted = Boolean(initiative.meetingDate && Date.now() >= new Date(initiative.meetingDate).getTime());
  const unionState = committeeState(initiative.pledgeCount, initiative.estimatedUnitSize);
  const unionPastFloor = unionState === 'past_floor' || unionState === 'ready';
  const mutedHandles = new Set(
    (participantsQuery.data?.participants ?? []).filter((p) => !p.canPost).map((p) => p.handle),
  );

  return (
    <LadderLevelsProvider initiativeId={initiativeId}>
    <VerifiedProvider initiativeId={initiativeId}>
    <TeamThreadOpener.Provider value={openTeamThread}>
    <ShowPostProvider value={mustAcceptPolicy ? null : postFocus.show}>
    <AnnouncementLinksProvider value={mustAcceptPolicy ? null : { present: presentCards, show: showAnnounced }}>
    <div ref={pageRef}>
      <DisplaySettingsSync initiativeId={initiativeId} />
      <div className="contents">
        <GroupKeySync initiativeId={initiativeId} onOpenSettings={() => {
          setTab('settings');
          setSettingsFocusNonce((n) => n + 1);
        }} />
        <RoomKeyNudge
          initiativeId={initiativeId}
          seat="organizer"
          onCompare={() => openRoomKey({ kind: 'compare' })}
          onGive={(handle) => openRoomKey({ kind: 'give', handle })}
        />
        <MeetingReminders initiativeId={initiativeId} enabled />
        <KnownKeysSync initiativeId={initiativeId} />
        <SealedUsernameSync initiativeId={initiativeId} />
        <OwnBookmarkSealing initiativeId={initiativeId} />
        <OwnLabelSealing initiativeId={initiativeId} author="organizer" />
        <BlocklistLabelSealing initiativeId={initiativeId} enabled />
      </div>
      <HistorySealing initiativeId={initiativeId} enabled />
      <NotifyLanguageOffer
        notifyOn={(notifyQuery.data?.notifyEmail ?? false) || (notifyQuery.data?.notifyPhone ?? false)}
        storedLang={notifyQuery.data?.notifyLang ?? null}
        save={saveNotifyLanguage}
      />
      <BroadcastBanner className="mb-4" />
      <CoOrganizerOutcomes initiativeId={initiativeId} />
      {initiative.frozen && (
        <FrozenBanner
          pauseReference={initiative.pauseReference}
          onContact={() => {
            setTab('support');
            setSupportFocusNonce((n) => n + 1);
          }}
        />
      )}
      {selfQuery.data && !selfQuery.data.canPost && (
        <MutedBanner
          mute={selfQuery.data.mute}
          onContact={() => {
            setTab('support');
            setSupportFocusNonce((n) => n + 1);
          }}
        />
      )}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-6 mb-1">
        <div className="min-w-0 sm:flex-1" data-tutorial="description">
          <div className="font-display text-[22px] font-semibold">{initiative.title}</div>
          <div id="guide-describe">
            {mustAcceptPolicy ? (
              <InitiativeDescriptionText initiative={initiative} />
            ) : (
              <EditInitiativeDescription initiativeId={initiativeId} initiative={initiative} />
            )}
          </div>
        </div>
        <InitiativeState initiative={initiative} className="self-start" />
      </div>
      <div className="flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-6 mb-6">
        <div className="min-w-0 sm:flex-1 flex flex-col items-start gap-2">
          <div className="self-stretch flex flex-wrap items-center gap-2">
            <JoinedCount
              count={initiative.participantCount}
              workforceSize={initiative.estimatedUnitSize}
              open={initiative.split ? { method: initiative.verificationMethod, split: initiative.split.members } : undefined}
              onClick={() => {
                setTab('participants');
                setParticipantsFocusNonce((n) => n + 1);
              }}
            />
            <NextUpdate nextMarkInMs={initiative.nextMarkInMs} onMark={refreshCounts} />
          </div>

          <AutoDeleteNotice
            autoDeleteAt={initiative.autoDeleteAt}
            autoDeleteDays={initiative.autoDeleteDays}
          />
          <div className="text-muted text-[13px]">
            {t('organizerDashboard.inviteCode')} <span className="font-mono">{inviteCode ?? '…'}</span>
            {notifyOptedIn !== null && <> · {t('organizerDashboard.notifyOptedIn', { count: notifyOptedIn })}</>}
          </div>
          <PrivacyLink />
        </div>
        {selfQuery.data && (
          <div className="w-full max-w-[320px] self-center sm:self-start sm:shrink-0">
            <SelfBadge
              username={mySelfName}
              handle={selfQuery.data.handle}
              avatar={selfQuery.data.avatar}
              domain={workplaceText(initiative)}
              emblem={selfQuery.data.emblem}
              standing="organizer"
              onClick={() => {
                setTab('settings');
                setIdentityFocusNonce((n) => n + 1);
              }}
            />
          </div>
        )}
      </div>

      {initiative.participantCount <= 1 && <InviteCard variant="first" initiativeId={initiativeId} onOpenFlyer={() => handleGuide('flyer')} />}

      <OrganizerGuide
        onNavigate={handleGuide}
        hasExistingUnion={initiative.hasExistingUnion}
        blocklistAvailable={initiative.verificationMethod === 'email_code'}
        codeOnlyJoins={initiative.codeIsEnough === true || initiative.verificationMethod === 'in_person'}
      />

      {initiative.codeJoinBurst && (
        <div role="note" className="mb-5 bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm">
          {t('organizerDashboard.burstNotice')}
        </div>
      )}
      <EventStack reveal={cardReveal} onPresent={setPresentCards}>
      {initiative.hasExistingUnion ? (
        <div role="note" className="mb-5 bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm">
          {t('existingUnion.dashboardNote')}
        </div>
      ) : initiative.unionDriveStartedAt ? (
        <StackItem id="drive">
        <CommitteeProgress variant="banner" pledgeCount={initiative.pledgeCount} estimatedUnitSize={initiative.estimatedUnitSize} confirmedOnly={confirmedPledges(t, initiative)} clock={<NextUpdate nextMarkInMs={initiative.nextMarkInMs} onMark={refreshCounts} />}>
          <div className="flex items-center gap-2">
            {selfQuery.data && (
              <PledgeSupport initiativeId={initiativeId} pledged={selfQuery.data.pledged} compact asOrganizer windingDown={mustAcceptPolicy} />
            )}
            {unionPastFloor && !mustAcceptPolicy && (
              <button
                type="button"
                aria-label={t('union.handoffHeading')}
                title={t('union.handoffHeading')}
                onClick={() => {
                  setTab('union');
                  setUnionHandoffNonce((n) => n + 1);
                }}
                className="cta-attention shrink-0 inline-flex h-9 w-9 items-center justify-center rounded-full border border-gold bg-gold/10 text-border cursor-pointer hover:opacity-85"
              >
                <NoteMark name="fist" fill="var(--mark-gold)" size={29} />
              </button>
            )}
          </div>
        </CommitteeProgress>
        </StackItem>
      ) : null}

      <div data-tutorial="events">
      {initiative.strikeDate && (
        <StackItem id="strike" urgent={initiative.checkinActive || isEventWindowOpen(initiative.strikeDate, initiative.strikeEnd)}>
        <StrikeCard
          checkinOpen={initiative.checkinActive} strikeDate={initiative.strikeDate} strikeEnd={initiative.strikeEnd} committedCount={initiative.strikeCommitmentCount} workforceSize={initiative.estimatedUnitSize} countPart={splitPart(t, initiative.split?.strike, initiative.verificationMethod)} started={strikeStarted} strikeDetails={initiative.strikeDetails} strikeDetailsSealed={initiative.strikeDetailsSealed} clock={<NextUpdate nextMarkInMs={initiative.nextMarkInMs} onMark={refreshCounts} />}>
          <div className="flex flex-col gap-5">
            <Checkin
              strikeDate={initiative.strikeDate}
              strikeEnd={initiative.strikeEnd}
              initiativeId={initiativeId}
              title={initiative.title}
              checkinActive={initiative.checkinActive}
              checkedInCount={participantsQuery.data?.summary.checkedInCount ?? 0}
              windingDown={mustAcceptPolicy}
              checkedInPart={splitPart(t, participantsQuery.data?.summary.split?.checkins, initiative.verificationMethod)}
              nextMarkInMs={participantsQuery.data?.nextMarkInMs}
            />
            {initiative.checkinActive && !mustAcceptPolicy && <MemberCheckin embedded flush session={initiative.checkinStartedAt ?? undefined} />}
            <StrikeShifts initiativeId={initiativeId} scope="group" strikeStart={initiative.strikeDate} strikeEnd={initiative.strikeEnd} windingDown={mustAcceptPolicy} />
            <div className="border-t border-border pt-4">
              <StrikeControls
                initiativeId={initiativeId}
                leading={
                  !strikeStarted && selfQuery.data ? (
                    <CommitToStrike initiativeId={initiativeId} committed={selfQuery.data.strikeCommitted} compact windingDown={mustAcceptPolicy} />
                  ) : undefined
                }
              />
            </div>
          </div>
        </StrikeCard>
        </StackItem>
      )}

      {initiative.meetingDate && (
        <StackItem id="meeting" urgent={isEventWindowOpen(initiative.meetingDate, initiative.meetingEnd)}>
        <MeetingCard meetingDate={initiative.meetingDate} meetingEnd={initiative.meetingEnd} committedCount={initiative.meetingCommitmentCount} workforceSize={initiative.estimatedUnitSize} countPart={splitPart(t, initiative.split?.meeting, initiative.verificationMethod)} started={meetingStarted} meetingDetails={initiative.meetingDetails} meetingDetailsSealed={initiative.meetingDetailsSealed} clock={<NextUpdate nextMarkInMs={initiative.nextMarkInMs} onMark={refreshCounts} />}>
          <MeetingControls
            initiativeId={initiativeId}
            leading={
              !meetingStarted && selfQuery.data ? (
                <CommitToMeeting initiativeId={initiativeId} committed={selfQuery.data.meetingCommitted} compact windingDown={mustAcceptPolicy} />
              ) : undefined
            }
          />
        </MeetingCard>
        </StackItem>
      )}

      {initiative.majorityTest && (
        <StackItem id="test" urgent={isEventWindowOpen(initiative.majorityTest.date)}>
        <MajorityTestCard
          initiativeId={initiativeId}
          test={initiative.majorityTest}
          committedCount={initiative.testCommittedCount ?? 0}
          tookPartCount={initiative.testTookPartCount ?? 0}
          self={selfQuery.data}
          isLead={true}
          windingDown={mustAcceptPolicy}
        />
        </StackItem>
      )}
      </div>

      <VerifiedEventsCards initiativeId={initiativeId} title={initiative.title} enabled={readsVerified} isLead windingDown={mustAcceptPolicy} />
      </EventStack>

      <ReissueNotice initiativeId={initiativeId} viewer="organizer" />
      <ReturnRequestsNotice initiativeId={initiativeId} enabled />
      <OrganizerNameSealCard initiativeId={initiativeId} />

      <div ref={stripRef}>
      <Tabs
        className={activeTab === 'feed' || activeTab === 'participants' || (activeTab === 'support' && contactUsHasSections(professional, hasReportThreads)) ? 'mb-0 rounded-t-md shadow-[3px_3px_0_var(--color-border)]' : undefined}
        tab={activeTab}
        onChange={(next) => {
          if (next === 'documents') setDocumentsFocus(null);
          setTab(next);
        }}
        tabs={
          [
            ['feed', t('organizerDashboard.tabFeed')],
            ['documents', t('documents.tab')],
            ...(initiative.hasExistingUnion ? [] : [['union', t('union.tab')]]),
            ['participants', t('organizerDashboard.tabParticipants')],
            ['data', t('data.tab')],
            ['support', t('support.tab')],
            ['settings', t('organizerDashboard.tabSettings')],
            ['manage', t('organizerDashboard.tabManage')],
          ].filter(([key]) => tabAllowed(key as Tab)) as [Tab, string][]
        }
        badges={{ feed: feedUnread + room.unread + (readsVerified ? verifiedChat.unread : 0) + markers.team.unread, support: supportUnread, documents: documentsUnread }}
      />
      </div>

      {activeTab === 'union' && !initiative.hasExistingUnion && (
        <TabPanel tabKey="union">
          <div id="guide-union">
            <UnionTab
              initiativeId={initiativeId}
              initiative={initiative}
              canEdit
              pledgeControl={
                selfQuery.data && initiative.unionDriveStartedAt ? (
                  <PledgeSupport initiativeId={initiativeId} pledged={selfQuery.data.pledged} asOrganizer windingDown={mustAcceptPolicy} />
                ) : undefined
              }
            />
          </div>
        </TabPanel>
      )}

      {activeTab === 'feed' && (
        <TabPanel tabKey="feed">
          {postsQuery.isError ? (
            <FeedLoadError onRetry={() => void postsQuery.refetch()} />
          ) : (
            <LeadChannels
              initiativeId={initiativeId}
              membersFocus={nav?.channel === 'members' ? nav.nonce : 0}
              verifiedFocus={nav?.channel === 'verified' ? nav.nonce : 0}
              postFocus={postFocus.focus}
              onPostFocusDone={postFocus.done}
              generalUnread={feedUnread}
              room={room}
              verified={readsVerified ? verifiedChat : null}
              onOpenDocuments={openDocuments}
              isMine={isMyRoomPost}
              teamWaiting={markers.team.unread}
              teamFocus={teamFocus}
              roomKeyFocus={roomKeyFocus}
              myHandle={selfQuery.data?.handle ?? null}
              canPost={selfQuery.data?.canPost ?? true}
              myUsername={myName}
              generalFeed={
                <Feed
                  initiativeId={initiativeId}
                  myUsername={myName}
                  viewer={{ role: 'organizer', handle: selfQuery.data?.handle ?? null }}
                  posts={postsQuery.data ?? []}
                  strikeDate={initiative.strikeDate}
                  checkinActive={initiative.checkinActive}
                  meetingDate={initiative.meetingDate}
                  hasExistingUnion={initiative.hasExistingUnion}
                  mutedHandles={mutedHandles}
                  focusTarget={nav?.tab === 'feed' ? nav.feedFocus : undefined}
                  focusNonce={nav?.tab === 'feed' && nav.feedFocus ? nav.nonce : undefined}
                  onOpenDocuments={openDocuments}
                  onLoadOlder={feedPagination.loadOlder}
                  hasMore={feedPagination.hasMore}
                  isLoadingOlder={feedPagination.isLoadingOlder}
                  onLoadNewer={feedPagination.loadNewer}
                  hasNewer={feedPagination.hasNewer}
                  isLoadingNewer={feedPagination.isLoadingNewer}
                  loadAround={feedPagination.loadAround}
                  onJumpToNewest={feedPagination.loadNewest}
                  readAt={markers.feed.readAt}
                  markerReady={markers.feed.ready}
                  onRead={markers.feed.markRead}
                  seekRequest={postFocus.focus?.channel === 'feed' ? postFocus.focus : null}
                  onSeekDone={postFocus.done}
                />
              }
            />
          )}
        </TabPanel>
      )}
      {activeTab === 'documents' && (
        <TabPanel tabKey="documents">
          <div id="guide-documents">
            <DocumentsTab key={documentsResetNonce} initiativeId={initiativeId} isOrganizer focusDocumentId={documentsFocus?.id} focusNonce={documentsFocus?.nonce} />
          </div>
        </TabPanel>
      )}
      {activeTab === 'participants' && (
        <TabPanel tabKey="participants">
          <RosterSections
            membersFocus={participantsFocusNonce}
            organizingFocus={nav?.section === 'ladder' ? { nonce: nav.nonce, anchor: 'guide-ladder' } : null}
            members={
              participantsQuery.isError ? (
                <Card>
                  <p role="alert" className="text-sm mb-3">
                    {t('organizerDashboard.participantsError')}
                  </p>
                  <Button variant="secondary" onClick={() => void participantsQuery.refetch()}>
                    {t('feed.retry')}
                  </Button>
                </Card>
              ) : participantsQuery.data ? (
                <Participants
                  initiativeId={initiativeId}
                  data={participantsQuery.data}
                  domain={workplaceText(initiative)}
                />
              ) : (
                <Card>{t('organizerDashboard.loading')}</Card>
              )
            }
            organizing={
              <div className="flex flex-col gap-4">
                <StandingCard initiativeId={initiativeId} initiative={initiative} />
                <TeamThreadOpener.Provider value={openTeamThread}>
                  <div id="guide-ladder" className="scroll-mt-4">
                    <LadderCard initiativeId={initiativeId} chooser={false} />
                  </div>
                </TeamThreadOpener.Provider>
                <CoverageCard initiativeId={initiativeId} />
                <TrustCard initiativeId={initiativeId} myUsername={myName} />
              </div>
            }
            history={<ParticipationCard initiativeId={initiativeId} />}
          />
        </TabPanel>
      )}
      {activeTab === 'data' && (
        <TabPanel tabKey="data">
          <DataTab initiativeId={initiativeId} />
        </TabPanel>
      )}
      {activeTab === 'support' && (
        <TabPanel tabKey="support">
          <div id="support-panel">
            <SupportChannels
              hasReports={hasReportThreads}
              professional={professional}
              ownUnread={markers.support.unread}
              professionalUnread={markers.professional.unread}
              reportUnread={markers.reportThreads.unread}
              ownThread={
                <SupportTab
                  initiativeId={initiativeId}
                  readAt={markers.support.readAt}
                  markerReady={markers.support.ready}
                  onRead={markers.support.markRead}
                />
              }
              professionalThread={
                <SupportTab
                  initiativeId={initiativeId}
                  who="professional"
                  readAt={markers.professional.readAt}
                  markerReady={markers.professional.ready}
                  onRead={markers.professional.markRead}
                />
              }
              reportThreads={
                <ReportThreads
                  initiativeId={initiativeId}
                  onRead={markers.refresh}
                />
              }
            />
          </div>
        </TabPanel>
      )}
      {activeTab === 'settings' && (
        <TabPanel tabKey="settings">
          <div className="flex flex-col gap-4">
            <LanguageSetting account />
            <div id="identity-setting">
              <AvatarSetting initiativeId={initiativeId} />
            </div>
            <OrganizerNotificationSetting initiativeId={initiativeId} />
            <PushToggle />
            <OrganizerRecoveryCodeSetting initiativeId={initiativeId} />
            <KeyWordsSetting initiativeId={initiativeId} />
            <TeamCheckWordsSetting initiativeId={initiativeId} />
            <AppearanceSetting account />
            <ThemeSetting account />
            <InstallSetting />
          </div>
        </TabPanel>
      )}
      {activeTab === 'manage' && (
        <TabPanel tabKey="manage">
          <div className="flex flex-col gap-4">
            {initiative.verificationMethod === 'email_code' && (
              <div id="guide-blocklist">
                <EmailBlocklist initiativeId={initiativeId} codeIsEnough={initiative.codeIsEnough === true} />
              </div>
            )}
            <div id="guide-flyer">
              <Flyer initiativeId={initiativeId} domain={workplaceText(initiative)} inPerson={initiative.verificationMethod === 'in_person'} />
            </div>
            {initiative.verificationMethod === 'in_person' && <VouchCard initiativeId={initiativeId} windingDown={mustAcceptPolicy} />}
            <PaperToolsCard />
            <WorkforceCard initiativeId={initiativeId} estimatedUnitSize={initiative.estimatedUnitSize} />
            <div id="guide-areas" className="scroll-mt-4">
              <AreasCard initiativeId={initiativeId} />
            </div>
            <JoiningSettings initiativeId={initiativeId} initiative={initiative} windingDown={mustAcceptPolicy} />
            <div id="guide-handover">
              <HandoverCard initiativeId={initiativeId} />
            </div>
            <div id="guide-close">
              <Manage initiativeId={initiativeId} />
            </div>
          </div>
        </TabPanel>
      )}

      <SiteFooter className="mt-8" />
      <SupportTheTeam className="mt-8" />
    </div>
    </AnnouncementLinksProvider>
    </ShowPostProvider>
    </TeamThreadOpener.Provider>
    </VerifiedProvider>
    </LadderLevelsProvider>
  );
}
