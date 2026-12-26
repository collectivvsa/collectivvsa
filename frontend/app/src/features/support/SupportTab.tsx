// The member's chat with the operators or with labor organizers, on either dashboard. A
// message sends only its words, and the server finds the member's thread from their session.
import { Fragment, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { Button, Card, Field, withGlossary } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { PenGlyph } from '../../components/PenGlyph';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { describeError } from '../../api/client';
import {
  getSupportThread,
  sendSupportMessage,
  deleteSupportMessage,
  editSupportMessage,
  type SupportThreadPageOpts,
  type SupportWith,
} from '../../api/support';
import { ChatLog } from '../feed/ChatLog';
import { AnchoredChat } from '../chat/AnchoredChat';
import { AnchorToggle } from '../chat/AnchorToggle';
import { ComposerBubble } from '../chat/ComposerBubble';
import { NewMessagesDivider, NEW_DIVIDER_SELECTOR } from '../feed/NewMessagesDivider';
import { useOpenMarker } from '../feed/openMarker';
import { SupportMessageRow } from './SupportMessageRow';
import { useSupportThread } from './useSupportThread';
import { useOwnMessageFlash } from '../chat/useOwnMessageFlash';
import { SearchPanel } from '../search/SearchPanel';
import { toChatBatch } from '../search/chatMatches';
import { useChatSeek } from '../search/useChatSeek';
import { searchInitiative } from '../../api/search';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';

export function useSupportWords(who: SupportWith) {
  const { t } = useTranslation();
  return who === 'professional'
    ? {
        heading: t('professional.heading'),
        intro: t('professional.intro'),
        about: t('professional.whoNote'),
        identityWarning: t('professional.identityWarning'),
        composeLabel: t('professional.composeLabel'),
        composePlaceholder: t('professional.composePlaceholder'),
        empty: t('professional.empty'),
      }
    : {
        heading: t('support.heading'),
        intro: t('support.intro'),
        about: t('support.teamNote'),
        identityWarning: t('support.identityWarning'),
        composeLabel: t('support.composeLabel'),
        composePlaceholder: t('support.composePlaceholder'),
        empty: t('support.empty'),
      };
}

export function SupportIntro({ who }: { who: SupportWith }) {
  const { t } = useTranslation();
  const words = useSupportWords(who);
  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3">
        <div>
          <h2 className="font-display text-[18px] font-semibold mb-1">{words.heading}</h2>
          <p className="text-[15px] text-text">{words.intro}</p>
        </div>
        {who === 'professional' ? (
          <NoteMark
            name="handshake"
            className="shrink-0"
            fill="var(--mark-neutral)"
            secondaryFill="var(--color-gold)"
            shadow="var(--mark-shadow)"
            {...cardMark('handshake')}
          />
        ) : (
          <NoteMark
            name="support"
            className="shrink-0"
            fill="var(--mark-neutral)"
            secondaryFill="var(--color-bg)"
            shadow="var(--mark-shadow)"
            {...cardMark('support')}
          />
        )}
        <p className="col-span-2 mb-3 text-[15px] text-text">{words.about}</p>
      </div>
      <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm">
        {words.identityWarning}
      </div>
      <p className="text-muted text-[13px] mt-3">{withGlossary(t('support.deletionNote'))}</p>
    </Card>
  );
}

export function SupportTab({
  initiativeId,
  who = 'team',
  readAt,
  markerReady,
  onRead,
}: {
  initiativeId: string;
  who?: SupportWith;
  readAt: string;
  markerReady: boolean;
  onRead: (iso: string) => void;
}) {
  const { t } = useTranslation();
  const words = useSupportWords(who);
  const { authFetch, session } = useAuth();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [postedNonce, setPostedNonce] = useState(0);
  const { ref: messageRef, insert: insertEmoji } = useCursorInsert(message, setMessage);
  const fieldId = who === 'professional' ? 'support-professional-content' : 'support-content';

  // The thread is held under the signed-in account, so two members signing in on one device never see each
  // other's.
  const subject = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const queryKey = [who === 'professional' ? 'support-professional' : 'support', initiativeId, subject];
  const fetchPage = useCallback(
    (opts: SupportThreadPageOpts) => getSupportThread(authFetch, who, opts),
    [authFetch, who],
  );
  const { messages, loadOlder, loadNewer, loadNewest, toPresent, beginWrite, hasMore, hasNewer, isLoadingOlder, isLoadingNewer, query } =
    useSupportThread(queryKey, fetchPage);
  const flashOwnMessage = useOwnMessageFlash(messages);
  const goToMessage = useChatSeek({ loadOlder, hasMore });

  const openMarker = useOpenMarker(readAt, markerReady);
  const firstUnreadId =
    openMarker === null
      ? null
      : (messages.find((m) => m.createdAt > openMarker && m.senderRole === 'admin')?.id ?? null);

  const remove = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: (id: string) => deleteSupportMessage(authFetch, who, id),
    onSuccess: (_r, id, ctx) => {
      if (!ctx.write.set((old) => old?.filter((m) => m.id !== id))) return;
      setError('');
    },
    onError: (err) => setError(describeError(t, err, 'support.errorGeneric')),
  });

  const edit = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: ({ id, body }: { id: string; body: string }) => editSupportMessage(authFetch, who, id, body),
    onSuccess: (updated, _v, ctx) => {
      if (!ctx.write.set((old) => old?.map((m) => (m.id === updated.id ? updated : m)))) return;
      setError('');
    },
    onError: (err) => setError(describeError(t, err, 'support.errorGeneric')),
  });

  // The words are not sealed on this device, since the operators, or the labor organizers, read them.
  // They see the conversation under an opaque reference, never the member's name or group.
  const send = useMutation({
    onMutate: () => ({ write: beginWrite() }),
    mutationFn: () => sendSupportMessage(authFetch, who, message.trim()),
    onSuccess: async (sent, _v, ctx) => {
      if (!ctx.write.set((old) => (old?.some((m) => m.id === sent.id) ? old : [...(old ?? []), sent]))) return;
      setMessage('');
      setError('');
      await toPresent();
      setPostedNonce((n) => n + 1);
      flashOwnMessage(sent.id);
    },
    onError: (err) => {
      setError(describeError(t, err, 'support.errorGeneric'));
    },
  });

  function submit() {
    if (!message.trim()) return;
    send.mutate();
  }

  // Search covers only this member's own thread, which the server takes from the session.
  return (
    <div className="flex flex-col gap-4">
      <SupportIntro who={who} />

      <AnchoredChat
        className="flex flex-col gap-4"
        search={
      <SearchPanel
        leading={<AnchorToggle />}
        label={t('search.threadPlaceholder')}
        fetchBatch={(query, cursor) =>
          searchInitiative(authFetch, initiativeId, { scope: who === 'professional' ? 'professional' : 'support', query, cursor }).then((p) => toChatBatch(t, p))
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
        onSeen={markerReady ? onRead : undefined}
        isEmpty={messages.length === 0}
        emptyLabel={words.empty}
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
        {messages.map((m) => {
          const mine = m.senderRole === 'member';
          const row = (
            <SupportMessageRow
              key={m.id}
              message={m}
              who={who}
              own={mine}
              onEdit={mine ? (body) => edit.mutateAsync({ id: m.id, body }) : undefined}
              onDelete={mine ? () => remove.mutate(m.id) : undefined}
              busy={(edit.isPending && edit.variables?.id === m.id) || (remove.isPending && remove.variables === m.id)}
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
      <Card className="relative">
        <span className="pointer-events-none absolute -left-2 -top-3 z-10">
          <PenGlyph className="h-36 w-auto" />
        </span>
        <Field label={words.composeLabel} htmlFor={fieldId} labelClassName="pl-4.5">
          <textarea
            ref={messageRef}
            id={fieldId}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={2}
            className="font-body bg-bg border border-border text-text w-full px-3 py-2.5 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
            placeholder={words.composePlaceholder}
          />
        </Field>
        {error && (
          <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
            {error}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <EmojiPickerButton onSelect={insertEmoji} disabled={send.isPending} placement="top" />
          <Button onClick={submit} disabled={send.isPending}>
            {send.isPending ? t('support.sendCtaBusy') : t('support.sendCta')}
          </Button>
        </div>
      </Card>
        }
      />
    </div>
  );
}
