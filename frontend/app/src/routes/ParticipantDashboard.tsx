// A member's dashboard for one group, also used by co-organizers: the feed, documents, union tools,
// members, the Data tab, the Contact tab, and settings with Leave. A co-organizer also gets the organizers'
// room and a Manage tab, without closing.
import { useCallback, useEffect, useState } from 'react';
import { useHoldPlaceBelow } from './useHoldPlaceBelow';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TabPanel, Tabs } from '../components/ui';
import { useAnchor, useAnchorReset } from '../features/chat/anchorMode';
import { InitiativeState } from '../components/InitiativeState';
import { PrivacyLink } from '../components/PrivacyLink';
import { SELF_LEVEL_TILE, SelfBadge } from '../components/SelfBadge';
import { JoinedCount } from '../components/JoinedCount';
import { NoteMark } from '../components/noteMarks';
import { AutoDeleteNotice } from '../components/AutoDeleteNotice';
import { NextUpdate } from '../components/NextUpdate';
import { useCountsRefresh } from '../api/countsRefresh';
import { useAuth } from '../auth/AuthContext';
import { workplaceText } from '../features/vouch/workplace';
import { VouchCard } from '../features/vouch/VouchCard';
import { confirmedPledges, splitPart } from '../features/vouch/splitCount';
import { useAttachVouches } from '../features/vouch/useAttachVouches';
import { MembershipSetting } from '../features/vouch/MembershipSetting';
import { fetchNewestPage } from '../api/postsCache';
import { getInitiative, getLeadContext } from '../api/initiatives';
import { getSelf, updateNotifyPreference } from '../api/participants';
import type { ParticipantSelf } from '../api/types';
import { listPosts } from '../api/posts';
import { Feed } from '../features/participant/Feed';
import { Feed as LeadFeed } from '../features/organizer/Feed';
import { LeadChannels } from '../features/organizer/LeadChannels';
import { MemberChannels } from '../features/teamThread/MemberChannels';
import { useRoomFeed } from '../features/organizer/useRoomFeed';
import { FeedLoadError } from '../features/feed/FeedLoadError';
import { useFeedPagination } from '../features/feed/useFeedPagination';
import { useInitiativeReadMarkers } from '../features/feed/useInitiativeReadMarkers';
import { CommitteeProgress } from '../features/committee/CommitteeProgress';
import { OrganizerGuide, type GuideStep } from '../features/organizer/OrganizerGuide';
import { committeeState } from '../features/committee/constants';
import { PledgeSupport } from '../features/participant/PledgeSupport';
import { UnionTab } from '../features/union/UnionTab';
import { AvatarSetting } from '../features/participant/AvatarSetting';
import { MembersWall } from '../features/participant/MembersWall';
import { CoOrganizerInvite } from '../features/participant/CoOrganizerInvite';
import { CoOrganizerRevoked } from '../features/participant/CoOrganizerRevoked';
import { NotificationPreferences } from '../features/participant/NotificationPreferences';
import { NotifyLanguageOffer } from '../features/notify/NotifyLanguageOffer';
import { PushToggle } from '../features/push/PushToggle';
import { LeaveInitiative } from '../features/participant/LeaveInitiative';
import { InstallSetting } from '../pwa/InstallSetting';
import { AppearanceSetting } from '../components/AppearanceSetting';
import { ThemeSetting } from '../components/ThemeSetting';
import { LanguageSetting } from '../components/LanguageSetting';
import { RecoveryCodeSetting } from '../features/participant/RecoveryCodeSetting';
import { SignInSetting } from '../features/participant/SignInSetting';
import { ReissueNotice } from '../features/organizer/ReissueNotice';
import { HandoverOfferNotice } from '../features/organizer/HandoverOfferNotice';
import { ReturnRequestsNotice } from '../features/organizer/ReturnRequestsNotice';
import { ReissueSetting } from '../features/organizer/ReissueSetting';
import { DataTab } from '../features/data/DataTab';
import { SupportTab } from '../features/support/SupportTab';
import { SupportChannels, contactUsHasSections, professionalSection } from '../features/support/SupportChannels';
import { useReportThreadList } from '../features/support/reportThreadsQuery';
import { ReportThreads } from '../features/support/ReportThreads';
import { BroadcastBanner } from '../features/broadcasts/BroadcastBanner';
import { MutedBanner } from '../features/moderation/MutedBanner';
import { FrozenBanner } from '../features/moderation/FrozenBanner';
import { SiteFooter } from '../components/SiteFooter';
import { SupportTheTeam } from '../components/SupportTheTeam';
import { Checkin } from '../features/participant/Checkin';
import { Checkin as LeadCheckin } from '../features/organizer/Checkin';
import { StrikeControls } from '../features/strike/StrikeControls';
import { MeetingControls } from '../features/meeting/MeetingControls';
import { EditInitiativeDescription, InitiativeDescriptionText } from '../features/organizer/EditInitiativeDescription';
import { EmailBlocklist } from '../features/organizer/EmailBlocklist';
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
import { LadderLevelsProvider, LevelMarkGlyph, WithLevel, levelLabel } from '../features/ladder/ladderLevels';
import { useMyName } from '../features/e2ee/useMyName';
import { useReadsVerifiedChat, VerifiedCheckGlyph, VerifiedProvider, WithVerified } from '../features/verified/verified';
import { VerifiedEventsCards } from '../features/verified/VerifiedEventsCards';
import { MajorityTestCard } from '../features/majorityTest/MajorityTestCard';
import { EventStack, StackItem } from '../features/eventStack/eventStack';
import { isEventWindowOpen } from '../features/eventOver';
import { Flyer } from '../features/organizer/Flyer';
import { useInviteCode } from '../features/organizer/useJoinQr';
import { CommitToStrike } from '../features/participant/CommitToStrike';
import { CommitToMeeting } from '../features/participant/CommitToMeeting';
import { StrikeCard } from '../features/strike/StrikeCard';
import { StrikeShifts } from '../features/strike/StrikeShifts';
import { DisplaySettingsSync } from '../display/DisplaySettingsSync';
import { GroupKeySync } from '../features/e2ee/GroupKeySync';
import { RoomKeyNudge } from '../features/e2ee/RoomKeyNudge';
import { VerifiedKeyNudge } from '../features/e2ee/VerifiedKeyNudge';
import { MeetingReminders } from '../features/teamThread/MeetingReminders';
import { MeetingInvites } from '../features/teamThread/MeetingInvites';
import { RecoveryCodeNudge } from '../features/participant/RecoveryCodeNudge';
import type { VerifiedKeyFocus } from '../features/e2ee/VerifiedKeyPanel';
import type { RoomKeyFocus } from '../features/e2ee/RoomKeyPanel';
import { KnownKeysSync } from '../features/e2ee/KnownKeysSync';
import { isMine } from '../features/feed/byHandle';
import { SealedUsernameSync } from '../features/e2ee/SealedUsernameSync';
import { OwnBookmarkSealing } from '../features/e2ee/OwnBookmarkSealing';
import { BlocklistLabelSealing, OwnLabelSealing } from '../features/e2ee/LabelSealing';
import { HistorySealing } from '../features/e2ee/HistorySealing';
import { KeyWordsSetting } from '../features/e2ee/KeyWordsSetting';
import { TeamCheckWordsSetting } from '../features/e2ee/TeamKeySync';
import { MeetingCard } from '../features/meeting/MeetingCard';
import { useParticipantRealtime } from '../features/participant/useParticipantRealtime';
import { INITIATIVE_POLL_INTERVAL_MS, summaryGone, summaryPoll } from '../api/initiativePoll';
import { DocumentsTab } from '../features/documents/DocumentsTab';
import { listOpenedDocuments } from '../features/documents/sealedDocuments';
import type { Post } from '../api/types';

type Tab = 'feed' | 'union' | 'documents' | 'participants' | 'data' | 'support' | 'settings' | 'manage';

export default function ParticipantDashboard() {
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

  const [supportFocusNonce, setSupportFocusNonce] = useState(0);
  const [unionHandoffNonce, setUnionHandoffNonce] = useState(0);
  const [participantsFocusNonce, setParticipantsFocusNonce] = useState(0);
  const [identityFocusNonce, setIdentityFocusNonce] = useState(0);
  const [documentsFocus, setDocumentsFocus] = useState<{ id: string; nonce: number } | null>(null);
  const [documentsResetNonce, setDocumentsResetNonce] = useState(0);
  const openDocuments = (id: string) => {
    setTab('documents');
    setDocumentsFocus((prev) => ({ id, nonce: (prev?.nonce ?? 0) + 1 }));
  };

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
  const [verifiedKeyFocus, setVerifiedKeyFocus] = useState<VerifiedKeyFocus | null>(null);
  const openVerifiedKey = () => {
    setTab('feed');
    setVerifiedKeyFocus({ nonce: Date.now() });
  };
  const [ownTeamFocus, setOwnTeamFocus] = useState<{ nonce: number; messageId?: string } | null>(null);
  const openTeamConversation = (messageId?: string) => {
    setTab('feed');
    setOwnTeamFocus({ nonce: Date.now(), messageId });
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
  const [recoveryFocusNonce, setRecoveryFocusNonce] = useState(0);
  useEffect(() => {
    if (recoveryFocusNonce === 0 || tab !== 'settings') return;
    requestAnimationFrame(() => {
      try {
        document.getElementById('recovery-code-setting')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
      }
    });
  }, [recoveryFocusNonce, tab]);

  const documentsQuery = useQuery({ queryKey: ['documents', initiativeId], queryFn: () => listOpenedDocuments(authFetch, initiativeId) });
  const hasDocuments = (documentsQuery.data?.length ?? 0) > 0;

  const initiativeQuery = useQuery({
    queryKey: ['initiative', initiativeId],
    queryFn: () => getInitiative(initiativeId, authFetch),
    refetchInterval: summaryPoll,
  });
  const groupGone = summaryGone(initiativeQuery);
  useParticipantRealtime(initiativeId, groupGone ? null : (session?.accessToken ?? null), authFetch);
  const queryClient = useQueryClient();
  const refreshCounts = useCountsRefresh(initiativeId);
  const postsQuery = useQuery({
    queryKey: ['posts', initiativeId],
    queryFn: () => fetchNewestPage(queryClient, initiativeId, 'feed', () => listPosts(authFetch, initiativeId)),
  });
  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });
  // A vouch waiting on this device is attached to the member's seat at its random moment, while the group
  // is open.
  const waitingVouchList = useAttachVouches(initiativeId, authFetch, selfQuery.data != null);
  const postingLimit = (() => {
    const summary = initiativeQuery.data;
    if (!summary?.postingConfirmedOnly || !selfQuery.data) return null;
    const inPerson = summary.verificationMethod === 'in_person';
    return selfQuery.data.confirmed === false
      ? { blocked: true, text: t(inPerson ? 'postingLimited.inPerson' : 'postingLimited.verified') }
      : { blocked: false, text: t(inPerson ? 'postingLimited.youShowInPerson' : 'postingLimited.youShowVerified') };
  })();
  // While a policy acceptance is owed, only the Data, Settings, Manage and Contact tabs are offered.
  // The server applies its own refusal to other writes.
  const mustAcceptPolicy = selfQuery.data?.policy?.mustAccept === true;
  const WIND_DOWN_TABS: Tab[] = ['data', 'settings', 'manage', 'support'];
  const tabAllowed = (key: Tab) => !mustAcceptPolicy || WIND_DOWN_TABS.includes(key);
  const documentsGone =
    documentsQuery.isSuccess && !hasDocuments && selfQuery.isSuccess && selfQuery.data?.coOrganizerState !== 'accepted';
  const manageGone = selfQuery.isSuccess && selfQuery.data?.coOrganizerState !== 'accepted';
  const activeTab: Tab =
    !tabAllowed(tab) ? 'data' : (tab === 'documents' && documentsGone) || (tab === 'manage' && manageGone) ? 'feed' : tab;

  const feedPagination = useFeedPagination(initiativeId);

  // Organizing controls appear only for an accepted co-organizer. The server checks that standing itself.
  const isLead = selfQuery.data?.coOrganizerState === 'accepted';
  const inviteCode = useInviteCode(initiativeId, isLead && initiativeQuery.data?.inviteCodeChanged === true);
  const coOrganizerState = selfQuery.data?.coOrganizerState;
  const [lastCoOrganizerState, setLastCoOrganizerState] = useState(coOrganizerState);
  const [acceptedHere, setAcceptedHere] = useState(false);
  if (coOrganizerState !== lastCoOrganizerState) {
    setLastCoOrganizerState(coOrganizerState);
    if (lastCoOrganizerState === 'pending' && coOrganizerState === 'accepted') setAcceptedHere(true);
  }
  const isSeatHolder = selfQuery.data?.isOrganizer === true;

  const [nav, setNav] = useState<{
    tab: Tab;
    feedFocus?: 'chat' | 'update' | 'poll' | 'meeting' | 'strike' | 'test';
    section?: 'describe' | 'blocklist' | 'flyer' | 'ladder' | 'areas';
    channel?: 'members' | 'verified';
    nonce: number;
  } | null>(null);

  const [presentCards, setPresentCards] = useState<ReadonlySet<string>>(() => new Set());
  const [cardReveal, setCardReveal] = useState<{ id: string; nonce: number } | null>(null);
  const { anchored, setAnchored } = useAnchor();
  const showAnnounced = (target: AnnouncementTarget) => {
    if (target === 'drive') {
      setTab('union');
      setNav((prev) => ({ tab: 'union', nonce: (prev?.nonce ?? 0) + 1 }));
      return;
    }
    if (anchored) setAnchored(false);
    setCardReveal((prev) => ({ id: target, nonce: (prev?.nonce ?? 0) + 1 }));
  };

  function handleGuide(step: GuideStep) {
    const target: Partial<Record<GuideStep, { tab: Tab; feedFocus?: 'chat' | 'update' | 'poll' | 'meeting' | 'strike' | 'test'; section?: 'describe' | 'blocklist' | 'flyer' | 'ladder' | 'areas'; channel?: 'members' | 'verified' }>> = {
      identity: { tab: 'settings' },
      describe: { tab, section: 'describe' },
      blocklist: { tab: 'manage', section: 'blocklist' },
      flyer: { tab: 'manage', section: 'flyer' },
      engage: { tab: 'feed', feedFocus: 'chat' },
      update: { tab: 'feed', feedFocus: 'update' },
      poll: { tab: 'feed', feedFocus: 'poll' },
      documents: { tab: 'documents' },
      strike: { tab: 'feed', feedFocus: 'strike' },
      meeting: { tab: 'feed', feedFocus: 'meeting' },
      union: { tab: 'union' },
      conversations: { tab: 'feed', channel: 'members' },
      verified: { tab: 'feed', channel: 'verified' },
      ladder: { tab: 'participants', section: 'ladder' },
      coverage: { tab: 'manage', section: 'areas' },
      test: { tab: 'feed', feedFocus: 'test' },
    };
    const next = target[step];
    if (!next) return;
    if (next.tab === 'documents') {
      setDocumentsFocus(null);
      setDocumentsResetNonce((n) => n + 1);
    }
    setTab(next.tab);
    if (step === 'identity') setIdentityFocusNonce((n) => n + 1);
    setNav((prev) => ({ ...next, nonce: (prev?.nonce ?? 0) + 1 }));
  }

  useEffect(() => {
    if (!nav) return;
    let id: string | null = null;
    if (nav.section === 'describe') id = 'guide-describe';
    else if (nav.section === 'blocklist') id = 'guide-blocklist';
    else if (nav.section === 'flyer') id = 'guide-flyer';
    else if (nav.section === 'areas') id = 'guide-areas';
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
  // For a co-organizer only: the handles of muted members, polled every 15 seconds.
  const leadContextQuery = useQuery({
    queryKey: ['lead-context', initiativeId],
    queryFn: () => getLeadContext(authFetch, initiativeId),
    enabled: isLead,
    refetchInterval: groupGone ? false : INITIATIVE_POLL_INTERVAL_MS,
  });
  const mutedHandles = new Set(leadContextQuery.data?.mutedHandles ?? []);

  // Dismissing the notice that a committed strike changed is kept in this browser's local storage under
  // the group's code, and removed at sign-out.
  const strikeChangedAt = selfQuery.data?.strikeChangedAt ?? null;
  const strikeDismissKey = `strike-change-dismissed:${initiativeId}`;
  const [strikeChangeDismissedAt, setStrikeChangeDismissedAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem(strikeDismissKey);
    } catch {
      return null;
    }
  });
  const showStrikeChanged = strikeChangedAt !== null && strikeChangeDismissedAt !== strikeChangedAt;
  const dismissStrikeChange = () => {
    if (!strikeChangedAt) return;
    try {
      localStorage.setItem(strikeDismissKey, strikeChangedAt);
    } catch {
    }
    setStrikeChangeDismissedAt(strikeChangedAt);
  };

  // Unread counts come from read marks kept on the server for this account, with a copy in this browser's
  // local storage that sign-out removes.
  const markers = useInitiativeReadMarkers(initiativeId);
  const saveNotifyLanguage = async (language: string) => {
    const result = await updateNotifyPreference(authFetch, { notifyLang: language });
    queryClient.setQueryData(['participant-self'], (old: ParticipantSelf | undefined) =>
      old ? { ...old, notifyLang: result.notifyLang } : old,
    );
    return result;
  };
  const myUsername = useMyName(selfQuery.data, initiativeId);
  const isMyRoomPost = (p: Post) => isMine(p, selfQuery.data?.handle);
  const room = useRoomFeed(initiativeId, isLead, markers.room);
  const readsVerified = useReadsVerifiedChat(initiativeId, isLead);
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
  const unionState = committeeState(initiative.pledgeCount, initiative.estimatedUnitSize);
  const unionPastFloor = unionState === 'past_floor' || unionState === 'ready';
  const strikeStarted = Boolean(initiative.strikeDate && Date.now() >= new Date(initiative.strikeDate).getTime());
  const meetingStarted = Boolean(initiative.meetingDate && Date.now() >= new Date(initiative.meetingDate).getTime());

  return (
    <LadderLevelsProvider
      initiativeId={initiativeId}
      me={selfQuery.data ? { handle: selfQuery.data.handle, name: myUsername ?? '' } : null}
    >
    <VerifiedProvider initiativeId={initiativeId} me={selfQuery.data?.handle ?? null}>
    <TeamThreadOpener.Provider value={isLead ? openTeamThread : null}>
    <ShowPostProvider value={isLead && !mustAcceptPolicy ? postFocus.show : null}>
    <AnnouncementLinksProvider value={mustAcceptPolicy ? null : { present: presentCards, show: showAnnounced }}>
    <div ref={pageRef}>
      <DisplaySettingsSync initiativeId={initiativeId} />
      <div className="contents">
        <GroupKeySync initiativeId={initiativeId} onOpenSettings={() => {
          setTab('settings');
          setSettingsFocusNonce((n) => n + 1);
        }} />
        {isLead && (
          <RoomKeyNudge
            initiativeId={initiativeId}
            seat="coOrganizer"
            onCompare={() => openRoomKey({ kind: 'compare' })}
            onGive={(handle) => openRoomKey({ kind: 'give', handle })}
          />
        )}
        <MeetingReminders initiativeId={initiativeId} enabled={isLead} />
        <MeetingInvites initiativeId={initiativeId} enabled={!isLead} refreshKey={markers.team.unread} onOpen={openTeamConversation} />
        <RecoveryCodeNudge initiativeId={initiativeId} self={selfQuery.data} onOpenSettings={() => {
          setTab('settings');
          setRecoveryFocusNonce((n) => n + 1);
        }} />
        {readsVerified && !isLead && <VerifiedKeyNudge initiativeId={initiativeId} onCompare={openVerifiedKey} />}
        <KnownKeysSync initiativeId={initiativeId} />
        <SealedUsernameSync initiativeId={initiativeId} />
        <OwnBookmarkSealing initiativeId={initiativeId} />
        <OwnLabelSealing initiativeId={initiativeId} author={selfQuery.data?.handle ? `@${selfQuery.data.handle}` : null} />
        <BlocklistLabelSealing initiativeId={initiativeId} enabled={isLead} />
      </div>
      <HistorySealing initiativeId={initiativeId} enabled={isLead} />
      <BroadcastBanner className="mb-4" />
      <NotifyLanguageOffer
        notifyOn={(selfQuery.data?.notifyEmail ?? false) || (selfQuery.data?.notifyPhone ?? false)}
        storedLang={selfQuery.data?.notifyLang ?? null}
        save={saveNotifyLanguage}
      />
      {selfQuery.data?.coOrganizerState === 'pending' && !mustAcceptPolicy && (
        <CoOrganizerInvite initiativeId={initiativeId} />
      )}
      {selfQuery.data?.coOrganizerRevokedUnseen && <CoOrganizerRevoked />}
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
      {showStrikeChanged && (
        <div role="alert" className="mb-4 bg-note-bg border-2 border-note-fg/40 text-note-fg rounded-md px-4 py-3">
          <div className="font-display font-semibold mb-1">{t('strikeChangedBanner.heading')}</div>
          <p className="text-sm mb-2">{t('strikeChangedBanner.body')}</p>
          <Button variant="ghost" onClick={dismissStrikeChange}>
            {t('strikeChangedBanner.dismissCta')}
          </Button>
        </div>
      )}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 sm:gap-6 mb-3">
        <div id="guide-describe" data-tutorial="description" className="min-w-0 sm:flex-1">
          <div className="font-display text-[22px] font-semibold">{initiative.title}</div>
          {isLead && !mustAcceptPolicy ? (
            <EditInitiativeDescription initiativeId={initiativeId} initiative={initiative} />
          ) : (
            <InitiativeDescriptionText initiative={initiative} />
          )}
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
            {t(initiative.inviteCodeChanged && !isLead ? 'participantDashboard.signInCode' : 'participantDashboard.inviteCode')}{' '}
            <span className="font-mono">{isLead ? (inviteCode ?? '…') : initiativeId}</span>
            {initiative.inviteCodeChanged && !isLead && <p>{t('participantDashboard.inviteCodeChanged')}</p>}
          </div>
          <PrivacyLink />
        </div>
        {selfQuery.data && (
          <div className="w-full max-w-[320px] self-center sm:self-start sm:shrink-0">
            <WithVerified handle={selfQuery.data.handle}>
            {(verified) => (
            <WithLevel handle={selfQuery.data.handle}>
              {(level) => (
                <SelfBadge
                  username={myUsername}
                  handle={selfQuery.data.handle}
                  avatar={selfQuery.data.avatar}
                  domain={workplaceText(initiative)}
                  emblem={selfQuery.data.emblem}
                  standing={selfQuery.data.coOrganizerState === 'accepted' ? 'coOrganizer' : 'member'}
                  level={level ? { glyph: <LevelMarkGlyph level={level} size={SELF_LEVEL_TILE} />, label: levelLabel(t, level) } : null}
                  verified={verified ? { glyph: <VerifiedCheckGlyph size={SELF_LEVEL_TILE} />, label: t('verified.label') } : null}
                  onClick={() => {
                    setTab('settings');
                    setIdentityFocusNonce((n) => n + 1);
                  }}
                />
              )}
            </WithLevel>
            )}
            </WithVerified>
          </div>
        )}
      </div>

      {(isLead || isSeatHolder) && <ReissueNotice initiativeId={initiativeId} viewer="lead" />}

      <HandoverOfferNotice initiativeId={initiativeId} enabled={isLead} seatHolder={isSeatHolder} />
      <ReturnRequestsNotice initiativeId={initiativeId} enabled={isLead} />

      {isLead && (
        <OrganizerGuide
          viewer="lead"
          startOpen={acceptedHere}
          bringIntoView={acceptedHere}
          onNavigate={handleGuide}
          hasExistingUnion={initiative.hasExistingUnion}
          blocklistAvailable={initiative.verificationMethod === 'email_code'}
          codeOnlyJoins={initiative.codeIsEnough === true || initiative.verificationMethod === 'in_person'}
        />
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
            {selfQuery.data && <PledgeSupport initiativeId={initiativeId} pledged={selfQuery.data.pledged} compact windingDown={mustAcceptPolicy} />}
            {isLead && unionPastFloor && !mustAcceptPolicy && (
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
          {isLead ? (
            <div className="flex flex-col gap-5">
              <LeadCheckin
                strikeDate={initiative.strikeDate}
                strikeEnd={initiative.strikeEnd}
                initiativeId={initiativeId}
                title={initiative.title}
                checkinActive={initiative.checkinActive}
                checkedInCount={leadContextQuery.data?.checkedInCount ?? 0}
                windingDown={mustAcceptPolicy}
                checkedInPart={splitPart(t, leadContextQuery.data?.checkinSplit, initiative.verificationMethod)}
                nextMarkInMs={leadContextQuery.data?.nextMarkInMs}
              />
              {initiative.checkinActive && !mustAcceptPolicy && <Checkin embedded flush session={initiative.checkinStartedAt ?? undefined} />}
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
          ) : (
            <>
              {!strikeStarted && selfQuery.data && (
                <CommitToStrike initiativeId={initiativeId} committed={selfQuery.data.strikeCommitted} windingDown={mustAcceptPolicy} />
              )}
              {initiative.checkinActive && !mustAcceptPolicy && <Checkin embedded session={initiative.checkinStartedAt ?? undefined} />}
              <StrikeShifts initiativeId={initiativeId} scope="group" strikeStart={initiative.strikeDate} strikeEnd={initiative.strikeEnd} windingDown={mustAcceptPolicy} />
            </>
          )}
        </StrikeCard>
        </StackItem>
      )}

      {initiative.meetingDate && (
        <StackItem id="meeting" urgent={isEventWindowOpen(initiative.meetingDate, initiative.meetingEnd)}>
        <MeetingCard meetingDate={initiative.meetingDate} meetingEnd={initiative.meetingEnd} committedCount={initiative.meetingCommitmentCount} workforceSize={initiative.estimatedUnitSize} countPart={splitPart(t, initiative.split?.meeting, initiative.verificationMethod)} started={meetingStarted} meetingDetails={initiative.meetingDetails} meetingDetailsSealed={initiative.meetingDetailsSealed} clock={<NextUpdate nextMarkInMs={initiative.nextMarkInMs} onMark={refreshCounts} />}>
          {isLead ? (
            <MeetingControls
              initiativeId={initiativeId}
              leading={
                !meetingStarted && selfQuery.data ? (
                  <CommitToMeeting initiativeId={initiativeId} committed={selfQuery.data.meetingCommitted} compact windingDown={mustAcceptPolicy} />
                ) : undefined
              }
            />
          ) : (
            !meetingStarted &&
            selfQuery.data && <CommitToMeeting initiativeId={initiativeId} committed={selfQuery.data.meetingCommitted} windingDown={mustAcceptPolicy} />
          )}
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
          isLead={isLead}
          windingDown={mustAcceptPolicy}
        />
        </StackItem>
      )}
      </div>

      <VerifiedEventsCards initiativeId={initiativeId} title={initiative.title} enabled={readsVerified} isLead={isLead} windingDown={mustAcceptPolicy} />
      </EventStack>

      {initiative.checkinActive && !initiative.strikeDate && !mustAcceptPolicy && <Checkin session={initiative.checkinStartedAt ?? undefined} />}

      <div ref={stripRef}>
      <Tabs
        className={activeTab === 'feed' || activeTab === 'participants' || (activeTab === 'support' && contactUsHasSections(professional, hasReportThreads)) ?'mb-0 rounded-t-md shadow-[3px_3px_0_var(--color-border)]' : undefined}
        tab={activeTab}
        onChange={(next) => {
          if (next === 'documents') setDocumentsFocus(null);
          setTab(next);
        }}
        tabs={
          [
            ['feed', t('participantDashboard.tabFeed')],
            ...(hasDocuments || isLead ? [['documents', t('documents.tab')]] : []),
            ...(initiative.hasExistingUnion ? [] : [['union', t('union.tab')]]),
            ['participants', t('participantDashboard.tabParticipants')],
            ['data', t('data.tab')],
            ['support', t('support.tab')],
            ['settings', t('participantDashboard.tabSettings')],
            ...(isLead ? [['manage', t('organizerDashboard.tabManage')]] : []),
          ].filter(([key]) => tabAllowed(key as Tab)) as [Tab, string][]
        }
        badges={{ feed: feedUnread + room.unread + (readsVerified ? verifiedChat.unread : 0) + markers.team.unread, support: supportUnread }}
      />
      </div>

      {activeTab === 'union' && !initiative.hasExistingUnion && (
        <TabPanel tabKey="union">
          <div id="guide-union">
            <UnionTab
              initiativeId={initiativeId}
              initiative={initiative}
              canEdit={isLead}
              pledgeControl={
                selfQuery.data && initiative.unionDriveStartedAt ? (
                  <PledgeSupport initiativeId={initiativeId} pledged={selfQuery.data.pledged} windingDown={mustAcceptPolicy} />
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
          ) : isLead ? (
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
              myUsername={myUsername}
              generalFeed={
            <LeadFeed
              initiativeId={initiativeId}
              myUsername={myUsername}
              posts={postsQuery.data ?? []}
              strikeDate={initiative.strikeDate}
              checkinActive={initiative.checkinActive}
              meetingDate={initiative.meetingDate}
              hasExistingUnion={initiative.hasExistingUnion}
              mutedHandles={mutedHandles}
              viewer={{ role: 'coOrganizer', handle: selfQuery.data?.handle ?? null }}
              focusTarget={nav?.tab === 'feed' ? nav.feedFocus : undefined}
              focusNonce={nav?.tab === 'feed' && nav.feedFocus ? nav.nonce : undefined}
              seekRequest={postFocus.focus?.channel === 'feed' ? postFocus.focus : null}
              onSeekDone={postFocus.done}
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
            />
              }
            />
          ) : (
            <MemberChannels
              initiativeId={initiativeId}
              generalUnread={feedUnread}
              team={markers.team}
              verified={readsVerified ? verifiedChat : null}
              verifiedKeyFocus={verifiedKeyFocus}
              teamFocus={ownTeamFocus}
              onOpenDocuments={openDocuments}
              canPost={selfQuery.data?.canPost ?? true}
              myUsername={myUsername}
              myHandle={selfQuery.data?.handle ?? null}
              generalFeed={
            <Feed
              initiativeId={initiativeId}
              posts={postsQuery.data ?? []}
              canPost={selfQuery.data?.canPost ?? true}
              postingLimit={postingLimit}
              myUsername={myUsername}
              myHandle={selfQuery.data?.handle ?? null}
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
            />
              }
            />
          )}
        </TabPanel>
      )}
      {activeTab === 'documents' && (hasDocuments || isLead) && (
        <TabPanel tabKey="documents">
          <DocumentsTab key={documentsResetNonce} initiativeId={initiativeId} isOrganizer={isLead} focusDocumentId={documentsFocus?.id} focusNonce={documentsFocus?.nonce} />
        </TabPanel>
      )}
      {activeTab === 'participants' && (
        <TabPanel tabKey="participants">
          <RosterSections
            membersFocus={participantsFocusNonce}
            organizingFocus={nav?.section === 'ladder' ? { nonce: nav.nonce, anchor: 'guide-ladder' } : null}
            members={
              <div id="participants-list" className="scroll-mt-4">
                <MembersWall
                  initiativeId={initiativeId}
                  domain={workplaceText(initiative)}
                  method={initiative.verificationMethod}
                  codeChanged={initiative.inviteCodeChanged === true && !isLead}
                  moderation={isLead ? { mutedHandles } : undefined}
                />
              </div>
            }
            organizing={
              <div className="flex flex-col gap-4">
                <StandingCard initiativeId={initiativeId} initiative={initiative} />
                <TeamThreadOpener.Provider value={isLead ? openTeamThread : null}>
                  <div id="guide-ladder" className="scroll-mt-4">
                    <LadderCard initiativeId={initiativeId} chooser={!isSeatHolder} />
                  </div>
                </TeamThreadOpener.Provider>
                <CoverageCard initiativeId={initiativeId} />
                <TrustCard initiativeId={initiativeId} myUsername={myUsername} />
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
              <AvatarSetting initiativeId={initiativeId} domain={workplaceText(initiative)} />
            </div>
            <MembershipSetting initiativeId={initiativeId} initiative={initiative} self={selfQuery.data} waiting={waitingVouchList} />
            <NotificationPreferences domain={initiative.domain} />
            <PushToggle />
            <div id="recovery-code-setting">
              <RecoveryCodeSetting initiativeId={initiativeId} self={selfQuery.data} />
            </div>
            <SignInSetting initiativeId={initiativeId} self={selfQuery.data} />
            <KeyWordsSetting initiativeId={initiativeId} />
            <TeamCheckWordsSetting initiativeId={initiativeId} />
            <AppearanceSetting account />
            <ThemeSetting account />
            <InstallSetting />
            <LeaveInitiative />
          </div>
        </TabPanel>
      )}

      {activeTab === 'manage' && isLead && (
        <TabPanel tabKey="manage">
          <div className="flex flex-col gap-4">
            <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm">
              {t('coOrganizer.manageNote')}
            </div>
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
            <ReissueSetting initiativeId={initiativeId} />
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
