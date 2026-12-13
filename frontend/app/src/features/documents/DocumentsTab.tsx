// The Documents tab: the organizers create, edit, print, export and delete documents and review
// suggestions, and other members read them and suggest edits. Every document is opened on this device.
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/AuthContext';
import {
  acceptSuggestion,
  createDocument,
  deleteDocument as deleteDocumentApi,
  editDocument,
  getDocument,
  listSuggestions,
  resolveSuggestion,
  suggestEdit,
} from '../../api/documents';
import type { Document, DocumentSuggestion } from '../../api/types';
import { useWindowedPages } from '../../api/windowedPages';
import { SearchPanel } from '../search/SearchPanel';
import { toChatBatch } from '../search/chatMatches';
import { searchInitiative } from '../../api/search';
import { hasConflictMarkers, renderMarkdownWithConflicts } from './markdown';
import { DocumentEditor } from './DocumentEditor';
import { printDocument } from './exportDocument';
import { DocumentWithSuggestions } from './SuggestionReview';
import { Card } from '../../components/ui';
import { Mark } from '../../components/marks';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { Bookshelf } from './Bookshelf';
import { BookPage } from './BookPage';
import { shortDateTime } from '../../i18n/dates';
import { VerifiedCheck } from '../verified/verified';
import { subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { subscribeVerifiedKeys } from '../../crypto/verifiedKeyStore';
import { subscribeRoomKeys } from '../../crypto/roomKeyStore';
import { subscribeTeamKeys } from '../../crypto/teamKeyStore';
import { getSelf } from '../../api/participants';
import { sealingLockedMessage } from '../feed/composerError';
import { TeamCheckCard } from '../e2ee/TeamKeySync';
import { DocumentSealNote } from '../e2ee/PostSealNote';
import { suggestionErrorMessage } from './suggestionError';
import { describeError } from '../../api/client';
import {
  editDocumentText,
  ensureTeamKeys,
  listOpenedDocuments,
  mergedBodyText,
  newDocumentText,
  openDocument,
  openSuggestion,
  sendSuggestion,
  withSealedDocumentMatches,
} from './sealedDocuments';

// When the keys held here change, the documents and suggestions are fetched and opened again.
function useReopenDocumentsOnKeys(): void {
  const qc = useQueryClient();
  useEffect(() => {
    const again = () => {
      void qc.invalidateQueries({ queryKey: ['documents'] });
      void qc.invalidateQueries({ queryKey: ['document'] });
      void qc.invalidateQueries({ queryKey: ['document-suggestions'] });
    };
    const offGroup = subscribeGroupKeys(again);
    const offVerified = subscribeVerifiedKeys(again);
    const offSuggestions = [subscribeTeamKeys, subscribeRoomKeys].map((on) => on(() => void qc.invalidateQueries({ queryKey: ['document-suggestions'] })));
    return () => {
      offGroup();
      offVerified();
      for (const off of offSuggestions) off();
    };
  }, [qc]);
}

type DocTemplate = 'blank' | 'demands' | 'plan';
const DOC_TEMPLATES: DocTemplate[] = ['blank', 'demands', 'plan'];
export const DOCUMENT_LOOK_EVERY_MS = 30_000;
const TEMPLATE_LABEL: Record<DocTemplate, string> = {
  blank: 'documents.templateBlank',
  demands: 'documents.templateDemands',
  plan: 'documents.templatePlan',
};

export function templateSeed(t: TFunction, template: DocTemplate): { title: string; body: string } {
  if (template === 'demands') return { title: t('documents.templates.demands.title'), body: t('documents.templates.demands.body') };
  if (template === 'plan') return { title: t('documents.templates.plan.title'), body: t('documents.templates.plan.body') };
  return { title: '', body: '' };
}

// The editor for a new document, an edit or a suggestion. A suggestion proposes a body and a note, never a
// new title.
function DocumentComposer({
  mode,
  initialTitle,
  initialBody,
  meta,
  busy,
  error,
  onSubmit,
  onCancel,
  onDirtyChange,
}: {
  mode: 'create' | 'edit' | 'suggest';
  initialTitle?: string;
  initialBody: string;
  meta?: string;
  busy: boolean;
  error?: string;
  onSubmit: (v: { title?: string; body: string; note?: string }) => void;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initialTitle ?? '');
  const [body, setBody] = useState(initialBody);
  const [note, setNote] = useState('');
  const dirty = title !== (initialTitle ?? '') || body !== initialBody;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  const conflictsRemain = hasConflictMarkers(body);
  const titleEditable = mode === 'create' || mode === 'edit';
  const canSubmit = (!titleEditable || title.trim().length > 0) && body.trim().length > 0 && !conflictsRemain;

  return (
    <div className="flex flex-col gap-3">
      <DocumentEditor
        value={body}
        onChange={setBody}
        placeholder={t('documents.bodyPlaceholder')}
        title={titleEditable ? title : (initialTitle ?? '')}
        onTitleChange={titleEditable ? setTitle : undefined}
        meta={meta}
      />
      {mode === 'suggest' && (
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('documents.notePlaceholder')}
          maxLength={2000}
          className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"
        />
      )}
      {conflictsRemain && <p className="text-sm text-red">{t('documents.resolveConflictFirst')}</p>}
      {error && <p className="text-sm text-red">{error}</p>}
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel} disabled={busy} className="text-sm rounded-md border border-border px-3 py-1.5 hover:bg-border/10 cursor-pointer disabled:opacity-50">
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={() => {
            const trimmed = title.trim();
            const retitled = mode === 'create' || trimmed !== (initialTitle ?? '').trim();
            onSubmit({ title: retitled ? trimmed : undefined, body, note: note.trim() || undefined });
          }}
          disabled={busy || !canSubmit}
          className="text-sm rounded-md bg-gold text-on-gold font-semibold px-3 py-1.5 hover:opacity-90 cursor-pointer disabled:opacity-50"
        >
          {mode === 'create' ? t('documents.saveNew') : mode === 'edit' ? t('documents.saveEdit') : t('documents.submitSuggestion')}
        </button>
      </div>
    </div>
  );
}

// One document. An edit is sent with the version it started from, and a suggestion with the body and
// version it was drafted against, so a save made in between is not silently overwritten.
function DocumentView({
  documentId,
  initiativeId,
  isOrganizer,
  onBack,
}: {
  documentId: string;
  initiativeId: string;
  isOrganizer: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const qc = useQueryClient();
  const [pane, setPane] = useState<'view' | 'edit' | 'suggest'>('view');
  const [suggested, setSuggested] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [suggestBase, setSuggestBase] = useState<{ body: string; version: number } | null>(null);
  const [editBase, setEditBase] = useState<{ body: string; version: number } | null>(null);

  useReopenDocumentsOnKeys();
  const selfQuery = useQuery({ queryKey: ['participant-self'], queryFn: () => getSelf(authFetch) });
  const docQuery = useQuery({
    queryKey: ['document', documentId],
    queryFn: async () => {
      const wire = await getDocument(authFetch, documentId);
      if (!wire || typeof wire.body !== 'string') throw new Error('document_without_body');
      return openDocument(initiativeId, wire);
    },
    refetchInterval: DOCUMENT_LOOK_EVERY_MS,
  });
  const openedDoc = docQuery.data;
  const suggestionsQuery = useQuery({
    queryKey: ['document-suggestions', documentId, openedDoc?.opened ?? 'plain', openedDoc?.documentNonce ?? ''],
    queryFn: async () => {
      const page = await listSuggestions(authFetch, documentId);
      if (openedDoc?.textSealed) await ensureTeamKeys(authFetch, initiativeId);
      return { ...page, suggestions: await Promise.all(page.suggestions.map((s) => openSuggestion(initiativeId, openedDoc!, s))) };
    },
    enabled: Boolean(openedDoc) && (isOrganizer || pane === 'view'),
    refetchInterval: DOCUMENT_LOOK_EVERY_MS,
  });
  const fetchSuggestionPage = useCallback(
    async (cursor: string | null) => {
      const page = await listSuggestions(authFetch, documentId, cursor);
      if (openedDoc?.textSealed) await ensureTeamKeys(authFetch, initiativeId);
      const rows = openedDoc ? await Promise.all(page.suggestions.map((s) => openSuggestion(initiativeId, openedDoc, s))) : page.suggestions;
      return { rows, cursor: page.cursor, hasMore: page.hasMore };
    },
    [authFetch, documentId, initiativeId, openedDoc],
  );
  const firstSuggestionPage = useMemo(
    () =>
      suggestionsQuery.data
        ? {
            rows: suggestionsQuery.data.suggestions,
            cursor: suggestionsQuery.data.cursor,
            hasMore: suggestionsQuery.data.hasMore,
          }
        : null,
    [suggestionsQuery.data],
  );
  const suggestionWindow = useWindowedPages<DocumentSuggestion>(firstSuggestionPage, fetchSuggestionPage);
  const doc = docQuery.data;

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['document', documentId] });
    qc.invalidateQueries({ queryKey: ['document-suggestions', documentId] });
    qc.invalidateQueries({ queryKey: ['documents', initiativeId] });
  };

  // Edits, suggestions and applied merges are sealed before they are sent. Dismissing a suggestion or
  // deleting a document sends no text.
  const editMutation = useMutation({
    mutationFn: async (v: { body: string; expectedVersion: number; title?: string }) =>
      editDocument(authFetch, documentId, await editDocumentText(initiativeId, docQuery.data!, { body: v.body, ...(v.title !== undefined ? { title: v.title } : {}) }), v.expectedVersion),
    onSuccess: () => {
      invalidateAll();
      setPane('view');
    },
    onError: () => qc.invalidateQueries({ queryKey: ['document', documentId] }),
  });
  const suggestMutation = useMutation({
    mutationFn: (v: { proposedBody: string; note?: string; baseBody: string; baseVersion: number }) =>
      sendSuggestion(initiativeId, docQuery.data!, v, { handle: selfQuery.data?.handle ?? null, fetcher: authFetch }, (body) => suggestEdit(authFetch, documentId, body)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['document-suggestions', documentId] });
      setPane('view');
      setSuggested(true);
    },
  });
  const applyMutation = useMutation({
    mutationFn: async (v: { suggestionId: string; mergedBody: string; expectedVersion: number }) =>
      acceptSuggestion(authFetch, documentId, v.suggestionId, await mergedBodyText(initiativeId, docQuery.data!, v.mergedBody), v.expectedVersion),
    onSuccess: invalidateAll,
    onError: invalidateAll,
  });
  const dismissMutation = useMutation({
    mutationFn: (suggestionId: string) => resolveSuggestion(authFetch, documentId, suggestionId, 'dismissed'),
    onSuccess: () => {
      invalidateAll();
      suggestionWindow.reset();
    },
  });
  const deleteMutation = useMutation({
    mutationFn: () => deleteDocumentApi(authFetch, documentId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents', initiativeId] });
      onBack();
    },
  });

  if (docQuery.isPending) return <p className="text-muted text-sm p-4">{t('common.loading')}</p>;
  if (docQuery.isError || !doc)
    return (
      <div className="flex flex-col items-start gap-3 p-4">
        <p className="text-muted text-sm">{t('documents.loadError')}</p>
        <button type="button" onClick={onBack} className="mark-lift inline-flex items-center gap-1 text-sm text-muted hover:text-text cursor-pointer">
          <Mark name="arrowLeft" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" /> {t('documents.backToList')}
        </button>
      </div>
    );

  if (pane === 'edit') {
    const eb = editBase ?? { body: doc.body, version: doc.version };
    return (
      <div id={`document-${documentId}`} className="flex flex-col gap-3">
        <h3 className="font-display text-lg">{t('documents.editTitle', { title: doc.title })}</h3>
        <DocumentComposer
          mode="edit"
          initialTitle={doc.title}
          initialBody={eb.body}
          meta={t('documents.revisionMeta', { v: doc.version, when: shortDateTime(doc.updatedAt) })}
          busy={editMutation.isPending}
          error={editMutation.isError ? (sealingLockedMessage(t, editMutation.error) ?? t('documents.saveError')) : undefined}
          onSubmit={(v) => editMutation.mutate({ body: v.body, expectedVersion: eb.version, title: v.title })}
          onCancel={() => setPane('view')}
        />
      </div>
    );
  }
  if (pane === 'suggest') {
    const base = suggestBase ?? { body: doc.body, version: doc.version };
    return (
      <div id={`document-${documentId}`} className="flex flex-col gap-3">
        <h3 className="font-display text-lg">{t('documents.suggestTitle', { title: doc.title })}</h3>
        <p className="text-sm text-muted">{t('documents.suggestIntro')}</p>
        {doc.textSealed && <TeamCheckCard initiativeId={initiativeId} />}
        <DocumentComposer
          mode="suggest"
          initialTitle={doc.title}
          initialBody={base.body}
          meta={t('documents.revisionMeta', { v: doc.version, when: shortDateTime(doc.updatedAt) })}
          busy={suggestMutation.isPending}
          error={suggestMutation.isError ? suggestionErrorMessage(t, suggestMutation.error) : undefined}
          onSubmit={(v) => suggestMutation.mutate({ proposedBody: v.body, note: v.note, baseBody: base.body, baseVersion: base.version })}
          onCancel={() => setPane('view')}
        />
      </div>
    );
  }

  const openSuggestions = suggestionWindow.rows.filter((s) => s.status === 'open');
  const ownPending = !isOrganizer && openSuggestions.length > 0;

  return (
    <div id={`document-${documentId}`} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <button type="button" onClick={onBack} className="mark-lift inline-flex items-center gap-1 text-sm text-muted hover:text-text cursor-pointer">
          <Mark name="arrowLeft" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" /> {t('documents.backToList')}
        </button>
        <div className="flex gap-1.5 flex-wrap">
          {doc.opened !== undefined && doc.opened !== 'open' ? null : isOrganizer ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditBase({ body: doc.body, version: doc.version });
                  setPane('edit');
                }}
                className="inline-flex items-center gap-1 text-sm rounded-md border border-border px-2.5 py-1 hover:bg-border/10 cursor-pointer"
              >
                <Mark name="edit" className={TOOL_MARK} /> {t('documents.edit')}
              </button>
              <button type="button" onClick={() => printDocument(doc.title, doc.body, t('common.closeAndBack'))} className="inline-flex items-center gap-1 text-sm rounded-md border border-border px-2.5 py-1 hover:bg-border/10 cursor-pointer">
                <Mark
                  name="printer"
                  className={TOOL_MARK}
                  fill="var(--mark-neutral)"
                  accent="var(--color-bg)"
                />{' '}
                {t('documents.print')}
              </button>
              <button type="button" onClick={() => void import('./docxExport').then((m) => m.downloadDocx(doc.title, doc.body))} className="inline-flex items-center gap-1 text-sm rounded-md border border-border px-2.5 py-1 hover:bg-border/10 cursor-pointer">
                <Mark name="download" className={TOOL_MARK} /> {t('documents.saveWord')}
              </button>
              <button type="button" onClick={() => setConfirmingDelete(true)} className="inline-flex items-center gap-1 text-sm rounded-md border border-red/50 text-red px-2.5 py-1 hover:bg-red/10 cursor-pointer">
                <Mark name="trash" className={TOOL_MARK} /> {t('documents.delete')}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSuggestBase({ body: doc.body, version: doc.version });
                setPane('suggest');
              }}
              className="inline-flex items-center gap-1 text-sm rounded-md border border-border px-2.5 py-1 hover:bg-border/10 cursor-pointer"
            >
              <Mark name="send" className={TOOL_MARK} /> {t('documents.suggestEdit')}
            </button>
          )}
        </div>
      </div>

      {doc.verifiedOnly && (
        <p className="flex items-center gap-2 text-[13px] text-muted" data-testid="document-verified-only">
          <VerifiedCheck size={20} label={null} />
          <span>{t('documents.verifiedOnlyNote')}</span>
        </p>
      )}

      {isOrganizer && confirmingDelete && (
        <div className="flex items-center gap-3 flex-wrap rounded-md border border-red/50 bg-red/10 px-3 py-2 text-sm">
          <span className="text-red">{t('documents.deleteConfirm', { title: doc.title })}</span>
          <button
            type="button"
            onClick={() => deleteMutation.mutate()}
            disabled={deleteMutation.isPending}
            className="font-semibold text-red hover:opacity-80 cursor-pointer disabled:opacity-50"
          >
            {t('documents.deleteConfirmCta')}
          </button>
          <button type="button" onClick={() => setConfirmingDelete(false)} disabled={deleteMutation.isPending} className="text-muted hover:text-text cursor-pointer disabled:opacity-50">
            {t('common.cancel')}
          </button>
          {deleteMutation.isError && <span className="text-red">{t('documents.deleteError')}</span>}
        </div>
      )}

      <DocumentSealNote initiativeId={initiativeId} doc={doc} />
      {isOrganizer ? (
        <DocumentWithSuggestions
          initiativeId={initiativeId}
          title={doc.title}
          meta={t('documents.revisionMeta', { v: doc.version, when: shortDateTime(doc.updatedAt) })}
          body={doc.body}
          version={doc.version}
          suggestions={openSuggestions}
          total={suggestionsQuery.data?.total ?? openSuggestions.length}
          pager={{
            hasMore: suggestionWindow.hasMore,
            hasEarlier: suggestionWindow.hasEarlier,
            busy: suggestionWindow.loading !== null,
            onLoadMore: suggestionWindow.loadMore,
            onLoadEarlier: suggestionWindow.loadEarlier,
          }}
          busy={applyMutation.isPending || dismissMutation.isPending}
          error={
            applyMutation.isError
              ? describeError(t, applyMutation.error, 'documents.saveError')
              : dismissMutation.isError
                ? describeError(t, dismissMutation.error, 'documents.saveError')
                : undefined
          }
          onApply={(suggestionId, mergedBody) => applyMutation.mutate({ suggestionId, mergedBody, expectedVersion: doc.version })}
          onDismiss={(suggestionId) => dismissMutation.mutate(suggestionId)}
        />
      ) : (
        <BookPage title={doc.title} meta={t('documents.revisionMeta', { v: doc.version, when: shortDateTime(doc.updatedAt) })}>
          {renderMarkdownWithConflicts(doc.body)}
        </BookPage>
      )}

      {(suggested || ownPending) && !isOrganizer && (
        <p className="text-sm text-teal">{t('documents.suggestionSubmitted')}</p>
      )}

    </div>
  );
}

const TOOL_MARK = 'h-7 w-auto shrink-0';

// A new document is sealed with the group key, or with the Verified chat's key when one of the organizers
// shares it only with verified members, a choice made once. Search over sealed documents is matched here.
export function DocumentsTab({
  initiativeId,
  isOrganizer,
  focusDocumentId,
  focusNonce,
}: {
  initiativeId: string;
  isOrganizer: boolean;
  focusDocumentId?: string;
  focusNonce?: number;
}) {
  const { t, i18n } = useTranslation();
  const { authFetch } = useAuth();
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [template, setTemplate] = useState<DocTemplate>('blank');
  const [writtenKey, setWrittenKey] = useState<string | null>(null);
  const written = writtenKey !== null;
  const liveKey = `${template}:${i18n.language}`;
  const onDirtyChange = useCallback(
    (dirty: boolean) => {
      if (dirty) setWrittenKey((k) => k ?? liveKey);
    },
    [liveKey],
  );
  const radioName = useId();

  useReopenDocumentsOnKeys();
  const listQuery = useQuery({
    queryKey: ['documents', initiativeId],
    queryFn: () => listOpenedDocuments(authFetch, initiativeId),
    refetchInterval: DOCUMENT_LOOK_EVERY_MS,
  });

  useEffect(() => {
    if (focusDocumentId) {
      setSelectedId(focusDocumentId);
      setCreating(false);
    }
  }, [focusDocumentId, focusNonce]);

  const createMutation = useMutation({
    mutationFn: async (v: { title: string; body: string }) => {
      return createDocument(authFetch, initiativeId, { ...(await newDocumentText(initiativeId, verifiedOnly ? 'verified' : 'all', v)), ...(verifiedOnly ? { verifiedOnly: true } : {}) });
    },
    onSuccess: (doc) => {
      qc.invalidateQueries({ queryKey: ['documents', initiativeId] });
      setCreating(false);
      setVerifiedOnly(false);
      setTemplate('blank');
      setWrittenKey(null);
      setSelectedId(doc.id);
    },
  });

  if (creating) {
    const seed = templateSeed(t, template);
    return (
      <div className="flex flex-col gap-3">
        <h3 className="font-display text-lg">{t('documents.newHeading')}</h3>
        {isOrganizer && (
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5 shrink-0" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} />
            <span>
              {t('documents.verifiedOnlyLabel')}
              <span className="block text-muted text-[11px] mt-0.5">{t('documents.verifiedOnlyHint')}</span>
            </span>
          </label>
        )}
        <fieldset disabled={written} className="flex flex-col gap-1.5 border-0 p-0 m-0" data-testid="document-templates">
          <legend className="text-[13px] font-medium mb-1 p-0">{t('documents.templateLabel')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1.5">
            {DOC_TEMPLATES.map((tpl) => (
              <label key={tpl} className="flex items-center gap-1.5 text-[13px]">
                <input type="radio" name={radioName} checked={template === tpl} onChange={() => setTemplate(tpl)} />
                {t(TEMPLATE_LABEL[tpl])}
              </label>
            ))}
          </div>
          <p className="text-muted text-[11px]">{t('documents.templateNote')}</p>
        </fieldset>
        <DocumentComposer
          key={writtenKey ?? liveKey}
          mode="create"
          initialTitle={seed.title}
          initialBody={seed.body}
          busy={createMutation.isPending}
          error={createMutation.isError ? (sealingLockedMessage(t, createMutation.error) ?? t('documents.saveError')) : undefined}
          onSubmit={(v) => createMutation.mutate({ title: v.title ?? '', body: v.body })}
          onCancel={() => {
            setCreating(false);
            setTemplate('blank');
            setWrittenKey(null);
          }}
          onDirtyChange={onDirtyChange}
        />
      </div>
    );
  }

  if (selectedId) {
    return <DocumentView documentId={selectedId} initiativeId={initiativeId} isOrganizer={isOrganizer} onBack={() => setSelectedId(null)} />;
  }

  const docs = listQuery.data ?? [];
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div>
            <h2 className="font-display text-xl">{t('documents.heading')}</h2>
            <p className="text-sm text-muted">{isOrganizer ? t('documents.introOrganizer') : t('documents.introParticipant')}</p>
          </div>
          <NoteMark
            name="book"
            className="shrink-0"
            fill="var(--mark-solo)"
            shadow="var(--mark-shadow)"
            {...cardMark('book')}
          />
        </div>
      </Card>
      <SearchPanel
        label={t('search.documentsPlaceholder')}
        unit="documents"
        fetchBatch={(query, cursor) =>
          searchInitiative(authFetch, initiativeId, { scope: 'documents', query, cursor })
            .then((p) => withSealedDocumentMatches(initiativeId, p, query))
            .then((p) => toChatBatch(t, p))
        }
        onOpen={(match) => setSelectedId(match.id)}
      />
      <Bookshelf
        documents={docs}
        onOpen={(id) => setSelectedId(id)}
        onCreate={isOrganizer ? () => setCreating(true) : undefined}
        addLabel={t('documents.newButton')}
      />
      {listQuery.isPending ? (
        <p className="text-muted text-sm">{t('common.loading')}</p>
      ) : docs.length === 0 ? (
        <p className="text-muted text-sm italic">{isOrganizer ? t('documents.emptyOrganizer') : t('documents.emptyParticipant')}</p>
      ) : null}
    </div>
  );
}

export type { Document };
