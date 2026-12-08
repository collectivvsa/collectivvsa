// A post the reader wrote, with Edit and Delete. The server checks again who may edit or delete it.
import { useState, type ReactNode, useEffect, useRef } from 'react';
import { openedPostWords, useOpenedTexts } from '../../crypto/openedTexts';
import { authorBinding, editedWords, type PostWordsPurpose } from '../../crypto/postBinding';
import type { TextBinding } from '../../crypto/postText';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { deletePost, editPost, editSealedPost } from '../../api/posts';
import { removePostFromCache, replacePostInCache } from '../../api/postsCache';
import type { Post } from '../../api/types';
import { EmojiPickerButton, useCursorInsert } from '../../components/EmojiPicker';
import { Linkify } from '../../components/Linkify';
import { type MessageKind, MessageRow } from './MessageRow';
import { composerErrorMessage } from './composerError';
import { plainEditAllowed, sealedFeedText, sealsPlainEdit, TEXT_LIMITS } from './sealedComposer';
import { ApiError } from '../../api/client';
import { PostSealNote } from '../e2ee/PostSealNote';
import { postDisplayText } from './automatedAnnouncement';
import { DELETE_MARK, EDIT_MARK, PostActionButton } from './PostActionButton';
import { useFeedChannel } from './feedChannel';

const MAX_EDITOR_PX = 480;

const MIN_EDITOR_PX = 260;

export function OwnUpdateMessage({
  initiativeId,
  post,
  author,
  kind,
  footer,
  badge,
  meta,
  onReply,
}: {
  initiativeId: string;
  post: Post;
  author: string;
  kind: MessageKind;
  footer?: ReactNode;
  badge?: ReactNode;
  meta?: ReactNode;
  onReply?: () => void;
}) {
  const { t } = useTranslation();
  useOpenedTexts();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const channel = useFeedChannel();
  const [editing, setEditing] = useState(false);
  const [bodyWidth, setBodyWidth] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const [draft, setDraft] = useState(post.content ?? '');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState('');
  const { ref: draftRef, insert: insertDraftEmoji } = useCursorInsert(draft, setDraft);

  useEffect(() => {
    const el = draftRef.current;
    if (!editing || !el) return;
    el.style.height = 'auto';
    const content = el.scrollHeight;
    if (content > 0) el.style.height = `${Math.min(content, MAX_EDITOR_PX)}px`;
  }, [draft, editing, draftRef]);

  const refreshDataTab = () => {
    void queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
  };

  // A sealed post can be edited only once it has opened here, from its opened text. Its sealed form never
  // goes into the box.
  const opened = post.textSealed ? openedPostWords(post) : null;
  const editableText = post.textSealed ? (opened?.state === 'open' ? opened.text : null) : (post.content ?? '');
  // Whether the edit is sealed, and under which author, thread and purpose, is fixed when the editor
  // opens, never decided from what the server says at the time of saving.
  const openedSealed = useRef(false);
  const openedBinding = useRef<TextBinding | null>(null);
  const sealingBinding = useRef<TextBinding | null>(null);
  const sealingPurpose = useRef<PostWordsPurpose>(editedWords(post).purpose);
  // Saving seals the edit with the channel's newest key held here. It goes plain only for a post with a
  // photo or file, in a build that takes them, and never because the server refused the sealed words.
  const edit = useMutation({
    mutationFn: async () => {
      if (openedSealed.current) {
        return editSealedPost(authFetch, post.id, await sealedFeedText(initiativeId, draft.trim(), openedBinding.current!, post.audience, sealingPurpose.current), post.editedAt ?? null);
      }
      if (sealingBinding.current) {
        const binding = sealingBinding.current;
        const sealed = await sealedFeedText(initiativeId, draft.trim(), binding, post.audience, sealingPurpose.current);
        return editSealedPost(authFetch, post.id, { ...sealed, sealedParent: binding.parent ?? '' }, post.editedAt ?? null);
      }
      if (!plainEditAllowed(post)) throw new ApiError(400, 'sealed_text_not_allowed');
      return editPost(authFetch, post.id, draft.trim(), post.editedAt ?? null);
    },
    onSuccess: (updated) => {
      replacePostInCache(queryClient, initiativeId, updated, channel);
      refreshDataTab();
      setEditing(false);
      setError('');
    },
    onError: (err) => setError(composerErrorMessage(t, err, 'feedEdit.errorGeneric')),
  });
  const del = useMutation({
    mutationFn: () => deletePost(authFetch, post.id),
    onSuccess: () => {
      removePostFromCache(queryClient, initiativeId, post.id, channel);
      refreshDataTab();
    },
    onError: (err) => setError(composerErrorMessage(t, err, 'feedEdit.errorGeneric')),
  });
  const busy = edit.isPending || del.isPending;
  const linkClass = 'mark-host bg-transparent border-none text-muted text-xs cursor-pointer hover:text-text px-0';

  const actions = editing ? undefined : confirmingDelete ? (
    <span className="flex items-center gap-2 text-xs">
      <span className="text-muted">{t('feedEdit.deleteConfirmPrompt')}</span>
      <button type="button" onClick={() => del.mutate()} disabled={busy} className="bg-transparent border-none text-red text-xs cursor-pointer px-0">
        {t('feedEdit.confirmCta')}
      </button>
      <button type="button" onClick={() => setConfirmingDelete(false)} disabled={busy} className={linkClass}>
        {t('feedEdit.cancelCta')}
      </button>
    </span>
  ) : (
    <span className="contents">
      {editableText !== null && <PostActionButton
        {...EDIT_MARK}
        action="edit"
        label={t('feedEdit.editCta')}
        tooltip={t('feedEdit.editTooltip')}
        onClick={() => {
          const measured = bodyRef.current?.offsetWidth ?? 0;
          setBodyWidth(measured > 0 ? Math.max(measured, MIN_EDITOR_PX) : null);
          openedSealed.current = post.textSealed === true;
          const words = editedWords(post);
          sealingPurpose.current = words.purpose;
          openedBinding.current = opened?.state === 'open' ? { author: authorBinding(post), parent: opened.parent ?? '', place: words.place } : null;
          sealingBinding.current = sealsPlainEdit(post) ? { author: authorBinding(post), parent: post.replyTo?.id ?? '', place: words.place } : null;
          setDraft(editableText);
          setEditing(true);
        }}
      />}
      <PostActionButton
        {...DELETE_MARK}
        action="delete"
        label={t('feedEdit.deleteCta')}
        tooltip={t('feedEdit.deleteTooltip')}
        onClick={() => setConfirmingDelete(true)}
      />
    </span>
  );

  return (
    <MessageRow
      author={author}
      avatar={post.authorAvatar}
      emblem={post.authorEmblem}
      authorHandle={post.authorHandle}
      kind={kind}
      timestamp={post.createdAt}
      own
      actions={actions}
      badge={badge}
      meta={editing ? undefined : meta}
      footer={editing ? undefined : footer}
      imageId={post.hasImage ? post.id : undefined}
      fileId={post.hasFile ? post.id : undefined}
      fileName={post.fileName}
      onReply={editing ? undefined : onReply}
      replyTo={post.replyTo}
      initiativeId={initiativeId}
      postId={post.id}
      replyCount={post.replyCount}
    >
      {editing ? (
        <div style={bodyWidth ? { minWidth: `${bodyWidth}px` } : undefined}>
          <textarea
            ref={draftRef}
            aria-label={t('feedEdit.editLabel')}
            maxLength={TEXT_LIMITS.post}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={2}
            style={{ maxHeight: `${MAX_EDITOR_PX}px`, overflowY: 'auto' }}
            className="font-body bg-bg border border-border text-text w-full px-3 py-2 rounded-md text-[15px] outline-none focus:border-gold resize-vertical"
          />
          <div className="flex items-center gap-3 mt-2 text-xs">
            <EmojiPickerButton onSelect={insertDraftEmoji} disabled={busy} />
            <button
              type="button"
              onClick={() => { if (draft.trim()) edit.mutate(); }}
              disabled={busy || !draft.trim()}
              className="bg-transparent border-none text-teal cursor-pointer px-0 disabled:opacity-50"
            >
              {t('feedEdit.editSaveCta')}
            </button>
            <button type="button" onClick={() => setEditing(false)} disabled={busy} className={linkClass}>
              {t('feedEdit.editCancelCta')}
            </button>
          </div>
          {error && <p role="alert" className="text-danger-fg text-xs mt-2">{error}</p>}
        </div>
      ) : (
        <>
          <div ref={bodyRef}>
            <Linkify text={postDisplayText(post, t)} mentions={post.mentions} />
          </div>
          <PostSealNote initiativeId={initiativeId} post={post} mine />
          {error && <p role="alert" className="text-danger-fg text-xs mt-2">{error}</p>}
        </>
      )}
    </MessageRow>
  );
}
