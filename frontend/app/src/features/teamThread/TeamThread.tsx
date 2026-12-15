// A member's conversation with the organizing team, from either side. Messages, edits and a meeting's
// place and note are sealed on this device to the team key and the member's own key.
import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { Button, Card, Field } from '../../components/ui';
import { PenGlyph } from '../../components/PenGlyph';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { describeError } from '../../api/client';
import type { SupportThreadPageOpts } from '../../api/support';
import {
  answerMeeting,
  deleteTeamMessage,
  editTeamMessage,
  getMyTeamThread,
  getTeamThread,
  inviteToMeeting,
  listTeamThreads,
  type TeamMeetingBody,
  markMeetingHeld,
  replyInTeamThread,
  writeToTeam,
  type TeamMessage,
  type TeamMessageText, type TeamThreadSummary, type TeamThreadsCursor
} from '../../api/noShortcuts';
import { heldPrivateKey, heldPublicKey } from '../../crypto/memberKeys';
import { useTeamKeys, type OwnKeys } from '../../crypto/teamKeyStore';
import { useGroupKeys } from '../e2ee/PostSealNote';
import { TeamCheckCard, TeamCheckedNote, TeamKeySync, useTeamCheck } from '../e2ee/TeamKeySync';
import { sealingLockedMessage } from '../feed/composerError';
import { meetingErrorMessage } from './meetingError';
import { TEAM_MESSAGE_MAX, teamMeetingBody, teamMessageShown, teamMessageText, withSealedTeamMatches, type TeamSealing } from './teamSealing';
import { searchInitiative } from '../../api/search';
import { ChatLog } from '../feed/ChatLog';
import { AnchoredChat } from '../chat/AnchoredChat';
import { AnchorToggle } from '../chat/AnchorToggle';
import { ComposerBubble } from '../chat/ComposerBubble';
import { composerModeButtonClass } from '../chat/composerModes';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../feed/NewMessagesDivider';
import { useOpenMarker } from '../feed/openMarker';
import { SearchPanel } from '../search/SearchPanel';
import { toChatBatch } from '../search/chatMatches';
import { useChatSeek } from '../search/useChatSeek';
import { useSupportThread } from '../support/useSupportThread';
import { useOwnMessageFlash } from '../chat/useOwnMessageFlash';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';
import { formatDateTime } from '../../i18n/dates';
import { TeamMessageRow } from './TeamMessageRow';
import { VerifyControl } from '../verified/verified';
import { MeetingForm, type MeetingDraft } from './MeetingForm';
import { FindSteppedForward } from './FindSteppedForward';
import type { TeamThreadFocus } from './teamThreadOpener';
import { shownName, useOpenedNames } from '../../crypto/openedNames';

const MAX_BODY = TEAM_MESSAGE_MAX;
const EPOCH = '1970-01-01T00:00:00.000Z';

function TeamChat({
  initiativeId,
  queryKey,
  fetchPage,
  send,
  search,
  sealing,
  emptyLabel,
  composeLabel,
  placeholder,
  active,
  readAt,
  markerReady,
  onRead,
  side,
  memberName,
  memberHandle,
  invite,
  seekMessage = null,
}: {
  initiativeId: string;
  queryKey: QueryKey;
  fetchPage: (opts: SupportThreadPageOpts) => Promise<TeamMessage[]>;
  send: (text: TeamMessageText) => Promise<TeamMessage>;
  search: { scope: 'team' } | { scope: 'teamThread'; handle: string };
  sealing: { thread: string | null; ownHandle: string | null };
  emptyLabel: string;
  composeLabel: string;
  placeholder: string;
  active: boolean;
  readAt?: string;
  markerReady?: boolean;
  onRead?: (iso: string) => void;
  side: 'member' | 'lead';
  memberName?: string;
  memberHandle?: string;
  invite?: (body: TeamMeetingBody) => Promise<TeamMessage>;
  seekMessage?: { id: string; nonce: number } | null;
}) {
  const { t } = useTranslation();
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  const composeId = useId();
  useTeamKeys();
  useGroupKeys();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const ownKeys = (): OwnKeys | null => {
    if (!subjectId) return null;
    const privateKey = heldPrivateKey(initiativeId, subjectId);
    const publicKey = heldPublicKey(initiativeId, subjectId);
    return privateKey && publicKey ? { initiativeId, subjectId, privateKey, publicKey } : null;
  };
  const seal: TeamSealing = {
    initiativeId, thread: sealing.thread ?? '', ownHandle: sealing.ownHandle ?? '', own: () => (sealing.thread && sealing.ownHandle ? ownKeys() : null),
    side, fetcher: authFetch,
  };
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [postedNonce, setPostedNonce] = useState(0);
  // A member's app that takes no team key it could seal to asks them to check someone on the team, in
  // place of the composer.
  const teamCheck = useTeamCheck(initiativeId);
  const checkHere = side === 'member' && teamCheck !== null;
  const [justChecked, setJustChecked] = useState(false);
  const [mode, setMode] = useState<'message' | 'meeting'>('message');
  const { ref: messageRef, insert: insertEmoji } = useCursorInsert(message, setMessage);

  const { messages, loadOlder, loadNewer, loadNewest, toPresent, beginWrite, hasMore, hasNewer, isLoadingOlder, isLoadingNewer, query } =
    useSupportThread<TeamMessage>(queryKey, fetchPage, { enabled: active });
  const flashOwnMessage = useOwnMessageFlash(messages);
  const goToMessage = useChatSeek({ loadOlder, hasMore });
  const servedSeek = useRef(0);
  useEffect(() => {
    if (!seekMessage || !active || !query.isSuccess || servedSeek.current === seekMessage.nonce) return;
    servedSeek.current = seekMessage.nonce;
    const frame = requestAnimationFrame(() => goToMessage(seekMessage.id));
    return () => cancelAnimationFrame(frame);
  }, [seekMessage, active, query.isSuccess, goToMessage]);

  const openMarker = useOpenMarker(readAt ?? EPOCH, Boolean(readAt) && Boolean(markerReady));
  const firstUnreadId = openMarker === null ? null : (messages.find((m) => m.createdAt > openMarker && !m.mine)?.id ?? null);
  const latestHeldId = side === 'lead' ? ([...messages].reverse().find((m) => m.meeting?.heldAt)?.id ?? null) : null;

  const refreshCounts = () => {
    void queryClient.invalidateQueries({ queryKey: ['read-markers', initiativeId] });
    void queryClient.invalidateQueries({ queryKey: ['team-threads', initiativeId] });
  };

  const remove = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: (id: string) => deleteTeamMessage(authFetch, id),
    onSuccess: (_r, id, ctx) => {
      if (!ctx.write.set((old) => old?.filter((m) => m.id !== id))) return;
      setError('');
      refreshCounts();
    },
    onError: (err) => setError(sealingLockedMessage(t, err) ?? describeError(t, err, 'organizerFeed.errorGeneric')),
  });
  const edit = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: async ({ id, body }: { id: string; body: string }) => editTeamMessage(authFetch, id, await teamMessageText(seal, body)),
    onSuccess: (updated, _v, ctx) => {
      if (!ctx.write.set((old) => old?.map((m) => (m.id === updated.id ? updated : m)))) return;
      setError('');
    },
    onError: (err) => setError(sealingLockedMessage(t, err) ?? describeError(t, err, 'organizerFeed.errorGeneric')),
  });
  const post = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: async () => send(await teamMessageText(seal, message.trim())),
    onSuccess: async (sent, _v, ctx) => {
      if (!ctx.write.set((old) => (old?.some((m) => m.id === sent.id) ? old : [...(old ?? []), sent]))) return;
      setMessage('');
      setError('');
      refreshCounts();
      await toPresent();
      setPostedNonce((n) => n + 1);
      flashOwnMessage(sent.id);
    },
    onError: (err) => setError(sealingLockedMessage(t, err) ?? describeError(t, err, 'organizerFeed.errorGeneric')),
  });

  const replaceMessage = (ctx: { write: ReturnType<typeof beginWrite> }, updated: TeamMessage) =>
    ctx.write.set((old) => old?.map((m) => (m.id === updated.id ? updated : m)));
  const meetingError = (err: unknown) => setError(meetingErrorMessage(t, err));
  const sendInvite = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: async (draft: MeetingDraft) => invite!(await teamMeetingBody(seal, draft)),
    onSuccess: async (sent, _v, ctx) => {
      if (!ctx.write.set((old) => (old?.some((m) => m.id === sent.id) ? old : [...(old ?? []), sent]))) return;
      setMode('message');
      setError('');
      refreshCounts();
      await toPresent();
      setPostedNonce((n) => n + 1);
      flashOwnMessage(sent.id);
    },
    onError: meetingError,
  });
  const answer = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: ({ id, value }: { id: string; value: 'yes' | 'no' }) => answerMeeting(authFetch, id, value),
    onSuccess: (updated, _v, ctx) => {
      if (replaceMessage(ctx, updated)) setError('');
      void queryClient.invalidateQueries({ queryKey: ['meeting-invites', initiativeId] });
    },
    onError: meetingError,
  });
  const held = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: ({ id, value }: { id: string; value: boolean }) => markMeetingHeld(authFetch, id, value),
    onSuccess: (updated, _v, ctx) => {
      if (!replaceMessage(ctx, updated)) return;
      setError('');
      void queryClient.invalidateQueries({ queryKey: ['participation', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['meeting-reminders', initiativeId] });
    },
    onError: meetingError,
  });

  function submit() {
    if (!message.trim()) return;
    post.mutate();
  }

  // Search returns sealed messages as stored, and they are opened and matched on this device.
  return (
    <AnchoredChat
      className="flex flex-col gap-4"
      notice={
        side === 'lead' && memberHandle && query.isSuccess && !latestHeldId ? (
          <VerifyControl initiativeId={initiativeId} handle={memberHandle} removeOnly />
        ) : undefined
      }
      search={
        <SearchPanel
          leading={<AnchorToggle />}
          label={t('search.threadPlaceholder')}
          fetchBatch={(q, cursor) =>
            searchInitiative(authFetch, initiativeId, { ...search, query: q, cursor })
              .then((p) => withSealedTeamMatches(seal, p, q))
              .then((p) => toChatBatch(t, p))
          }
          onOpen={(match) => goToMessage(match.id)}
        />
      }
      log={
        query.isError && messages.length === 0 ? (
          <Card>
            <p role="alert" className="text-sm mb-3">
              {t('support.loadError')}
            </p>
            <Button variant="secondary" onClick={() => void query.refetch()}>
              {t('feed.retry')}
            </Button>
          </Card>
        ) : (
          <ChatLog
            bottomSlot={<ComposerBubble />}
            scrollKey={messages.length ? messages[messages.length - 1].id : 'empty'}
            onSeen={markerReady && onRead ? onRead : undefined}
            isEmpty={messages.length === 0}
            emptyLabel={emptyLabel}
            itemCount={messages.length}
            hasMore={hasMore}
            isLoadingOlder={isLoadingOlder}
            onLoadOlder={loadOlder}
            hasNewer={hasNewer}
            isLoadingNewer={isLoadingNewer}
            onLoadNewer={loadNewer}
            onJumpToNewest={loadNewest}
            scrollToBottomSignal={postedNonce}
            initialScrollToSelector={firstUnreadId ? NEW_DIVIDER_SELECTOR : undefined}
          >
            {messages.map((raw) => {
              const m = teamMessageShown(seal, raw, t);
              const verifyHere = side === 'lead' && memberHandle && m.id === latestHeldId;
              const editable = m.mine && !m.meeting && !m.trustShare && (!raw.bodySealed || m.opened === true);
              const row = (
                <TeamMessageRow
                  key={m.id}
                  message={m}
                  onEdit={editable ? (body) => edit.mutateAsync({ id: m.id, body }) : undefined}
                  onDelete={m.mine ? () => remove.mutate(m.id) : undefined}
                  busy={
                    (edit.isPending && edit.variables?.id === m.id) ||
                    (remove.isPending && remove.variables === m.id) ||
                    (answer.isPending && answer.variables?.id === m.id) ||
                    (held.isPending && held.variables?.id === m.id)
                  }
                  side={side}
                  memberName={memberName}
                  onAnswer={side === 'member' ? (value) => answer.mutate({ id: m.id, value }) : undefined}
                  onMarkHeld={side === 'lead' ? (value) => held.mutate({ id: m.id, value }) : undefined}
                  meetingHeldExtra={verifyHere ? <VerifyControl initiativeId={initiativeId} handle={memberHandle} /> : undefined}
                  initiativeId={initiativeId}
                />
              );
              return m.id === firstUnreadId ? (
                <Fragment key={m.id}>
                  <NewMessagesDivider />
                  {row}
                </Fragment>
              ) : (
                row
              );
            })}
          </ChatLog>
        )
      }
      composer={
        checkHere ? (
          <TeamCheckCard initiativeId={initiativeId} onChecked={() => setJustChecked(true)} />
        ) : (
        <>
        {justChecked && side === 'member' && <TeamCheckedNote />}
        <Card className="relative">
          <span className="pointer-events-none absolute -left-2 -top-3 z-10">
            <PenGlyph className="h-36 w-auto" />
          </span>
          {invite && (
            <div className="flex items-center gap-2 mb-3 flex-wrap pl-4.5">
              <button type="button" aria-pressed={mode === 'message'} onClick={() => setMode('message')} className={composerModeButtonClass(mode === 'message')}>
                {t('feed.categoryMessage')}
              </button>
              <button type="button" aria-pressed={mode === 'meeting'} onClick={() => setMode('meeting')} className={composerModeButtonClass(mode === 'meeting')}>
                {t('organizerFeed.modeMeeting')}
              </button>
            </div>
          )}
          {invite && mode === 'meeting' ? (
            <MeetingForm onSend={(draft) => sendInvite.mutateAsync(draft)} busy={sendInvite.isPending} error={error} />
          ) : (
            <>
              <Field label={composeLabel} htmlFor={composeId} labelClassName="pl-4.5">
                <textarea
                  ref={messageRef}
                  id={composeId}
                  placeholder={placeholder}
                  maxLength={MAX_BODY}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={2}
                  className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
                />
              </Field>
              {error && (
                <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                  {error}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <EmojiPickerButton onSelect={insertEmoji} disabled={post.isPending} placement="top" />
                <Button onClick={submit} disabled={post.isPending || !message.trim()}>
                  {post.isPending ? t('teamThread.sendCtaBusy') : t('teamThread.sendCta')}
                </Button>
              </div>
            </>
          )}
        </Card>
        </>
        )
      }
    />
  );
}

// The member's own conversation, held under their account, so two members signing in on one device never
// share it.
export function MemberTeamThread({
  initiativeId,
  active,
  readAt,
  markerReady,
  onRead,
  myHandle = null,
  seekMessage = null,
}: {
  initiativeId: string;
  active: boolean;
  readAt: string;
  markerReady: boolean;
  onRead: (iso: string) => void;
  myHandle?: string | null;
  seekMessage?: { id: string; nonce: number } | null;
}) {
  const { t } = useTranslation();
  const { authFetch, session } = useAuth();
  const subject = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const fetchPage = useCallback((opts: SupportThreadPageOpts) => getMyTeamThread(authFetch, initiativeId, opts), [authFetch, initiativeId]);
  const send = useCallback((text: TeamMessageText) => writeToTeam(authFetch, initiativeId, text), [authFetch, initiativeId]);
  return (
    <div className="flex flex-col gap-4">
      <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm">
        {t('teamThread.identityHint')}
      </div>
      <TeamKeySync initiativeId={initiativeId} />
      <TeamChat
        initiativeId={initiativeId}
        queryKey={['team-thread', initiativeId, subject]}
        fetchPage={fetchPage}
        send={send}
        search={{ scope: 'team' }}
        sealing={{ thread: myHandle, ownHandle: myHandle }}
        side="member"
        emptyLabel={t('teamThread.empty')}
        composeLabel={t('teamThread.composeLabel')}
        placeholder={t('teamThread.placeholder')}
        active={active}
        readAt={readAt}
        markerReady={markerReady}
        onRead={onRead}
        seekMessage={seekMessage}
      />
    </div>
  );
}

// The organizers' view: every member's conversation, the most recent first, one open at a time. It says
// when a member's app has reported that it cannot write back yet.
export function LeadTeamThreads({
  initiativeId,
  active,
  focus,
  myHandle = null,
}: {
  initiativeId: string;
  active: boolean;
  focus?: TeamThreadFocus | null;
  myHandle?: string | null;
}) {
  const { t } = useTranslation();
  useOpenedNames();
  const { authFetch, session } = useAuth();
  const [open, setOpen] = useState<{ handle: string; name: string } | null>(null);
  useEffect(() => {
    if (focus) setOpen({ handle: focus.handle, name: focus.name });
  }, [focus]);
  const list = useQuery({
    queryKey: ['team-threads', initiativeId],
    queryFn: () => listTeamThreads(authFetch, initiativeId),
    refetchInterval: active && !open ? 30_000 : false,
  });
  const [older, setOlder] = useState<{ threads: TeamThreadSummary[]; next: TeamThreadsCursor | null }>({ threads: [], next: null });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const nextCursor = older.threads.length > 0 ? older.next : (list.data?.next ?? null);
  const loadOlder = useCallback(async () => {
    if (!nextCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await listTeamThreads(authFetch, initiativeId, nextCursor);
      setOlder((o) => ({ threads: [...o.threads, ...page.threads], next: page.next ?? null }));
    } finally {
      setLoadingOlder(false);
    }
  }, [authFetch, initiativeId, nextCursor, loadingOlder]);
  const subject = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const handle = open?.handle ?? '';
  const [canWrite, setCanWrite] = useState<{ handle: string; canWrite: boolean | null } | null>(null);
  const queryClient = useQueryClient();
  const fetchPage = useCallback(
    (opts: SupportThreadPageOpts) =>
      getTeamThread(authFetch, initiativeId, handle, opts).then((r) => {
        setCanWrite({ handle, canWrite: r.member.canWrite ?? null });
        if (!opts.before) {
          void queryClient.invalidateQueries({ queryKey: ['read-markers', initiativeId] });
          void queryClient.invalidateQueries({ queryKey: ['team-threads', initiativeId] });
        }
        return r.messages;
      }),
    [authFetch, initiativeId, handle, queryClient],
  );
  const send = useCallback((text: TeamMessageText) => replyInTeamThread(authFetch, initiativeId, handle, text), [authFetch, initiativeId, handle]);
  const invite = useCallback((body: TeamMeetingBody) => inviteToMeeting(authFetch, initiativeId, handle, body), [authFetch, initiativeId, handle]);

  if (open) {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <button type="button" className="bg-transparent border-none p-0 text-teal text-xs underline cursor-pointer mb-1" onClick={() => setOpen(null)}>
            {t('teamThread.backToList')}
          </button>
          <h3 className="font-display text-base font-semibold">{t('teamThread.leadTitle', { username: open.name })}</h3>
          {canWrite?.handle === open.handle && canWrite.canWrite === false && (
            <p className="text-muted text-[13px] leading-relaxed mt-1" data-testid="member-cannot-write">
              {t('teamThread.memberCannotWrite', { username: open.name })}
            </p>
          )}
        </div>
        <TeamChat
          key={open.handle}
          initiativeId={initiativeId}
          queryKey={['team-thread', initiativeId, 'lead', open.handle, subject]}
          fetchPage={fetchPage}
          send={send}
          search={{ scope: 'teamThread', handle: open.handle }}
          sealing={{ thread: open.handle, ownHandle: myHandle }}
          side="lead"
          memberName={open.name}
          memberHandle={open.handle}
          invite={invite}
          emptyLabel={t('teamThread.leadThreadEmpty')}
          composeLabel={t('teamThread.leadComposeLabel', { username: open.name })}
          placeholder={t('teamThread.leadPlaceholder', { username: open.name })}
          active={active}
          seekMessage={focus?.messageId && focus.handle === open.handle ? { id: focus.messageId, nonce: focus.nonce } : null}
        />
      </div>
    );
  }
  const firstPage = list.data?.threads ?? [];
  const onFirstPage = new Set(firstPage.map((th) => th.memberHandle));
  const threads = [...firstPage, ...older.threads.filter((th) => !onFirstPage.has(th.memberHandle))];
  return (
    <Card>
      <FindSteppedForward onChoose={(m) => setOpen({ handle: m.handle, name: m.name })} />
      {list.isSuccess && threads.length === 0 && <p className="text-sm">{t('teamThread.leadEmpty')}</p>}
      <ul className="flex flex-col divide-y divide-border" data-testid="team-threads">
        {threads.map((th) => (
          <li key={th.memberHandle}>
            <button
              type="button"
              onClick={() => setOpen({ handle: th.memberHandle, name: shownName(th.memberSealedName, th.memberName, th.memberHandle) ?? th.memberHandle })}
              className="mark-lift w-full bg-transparent border-none py-2.5 text-left cursor-pointer flex items-center gap-2"
            >
              <span className="font-semibold text-sm">@{shownName(th.memberSealedName, th.memberName, th.memberHandle) ?? th.memberHandle}</span>
              <span className="text-muted text-[11px]">{formatDateTime(th.lastAt)}</span>
              {(th.unread ?? th.lastFromMember) && (
                <span className="ms-auto rounded-sm bg-gold/20 px-1.5 py-0.5 text-[11px] font-semibold">{t('teamThread.new')}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {nextCursor && (
        <button
          type="button"
          onClick={() => void loadOlder()}
          disabled={loadingOlder}
          className="mark-lift mt-2 bg-transparent border-none p-0 text-teal text-xs underline cursor-pointer disabled:opacity-60"
        >
          {t('teamThread.loadMore')}
        </button>
      )}
    </Card>
  );
}
