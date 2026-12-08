// Opens, on this device, the sealed values the Data tab sends to a viewer who may read them, with the same
// keys, purposes and bindings as the screens that show them. What does not open stays withheld.
import { useSyncExternalStore } from 'react';
import type { Document, DocumentSuggestion, SealedOpening } from '../../api/types';
import type { Copy } from '../../i18n/copy';
import { subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { openedName, useOpenedNames } from '../../crypto/openedNames';
import { heldOwnPair, openedOwnBookmarkName, useOwnBookmarkNames } from '../../crypto/ownBookmarkNames';
import { openedFieldText, openedText, useOpenedTexts } from '../../crypto/openedTexts';
import { NO_BINDING, type TextPurpose } from '../../crypto/postText';
import { postLabelBinding } from '../../crypto/postLabel';

const POST_LABEL_FIELDS: Record<string, Copy> = {
  '': 'data.inv.fieldValue.no',
  management: 'data.inv.field.management-response',
  win: 'data.inv.field.label-win',
  whyIn: 'data.inv.field.label-why-in',
};
import { openedTeamMessage, subscribeTeamKeys, useTeamKeys } from '../../crypto/teamKeyStore';
import { openSuggestion } from '../documents/sealedDocuments';
import { subscribeVerifiedKeys } from '../../crypto/verifiedKeyStore';

export type OpenedField =
  | { state: 'pending' }
  | { state: 'open'; text: string; parent?: string; value?: Copy; history?: true }
  | { state: 'locked' }
  | { state: 'unreadable' };

function firstNotOpen(all: OpenedField[]): OpenedField | null {
  for (const state of ['pending', 'locked', 'unreadable'] as const) if (all.some((a) => a.state === state)) return { state };
  return null;
}

// Opened suggestions are kept in memory only. Those not yet open are asked again when the team or Verified
// chat keys change, and all are dropped when the group's keys do.
const suggestions = new Map<string, OpenedField>();
const suggestionListeners = new Set<() => void>();
let suggestionVersion = 0;
const suggestionsChanged = () => {
  suggestionVersion += 1;
  for (const l of suggestionListeners) l();
};
subscribeGroupKeys(() => {
  suggestions.clear();
  suggestionsChanged();
});
const retrySuggestions = () => {
  for (const [k, v] of suggestions) if (v.state !== 'open') suggestions.delete(k);
  suggestionsChanged();
};
subscribeTeamKeys(retrySuggestions);
subscribeVerifiedKeys(retrySuggestions);

function openedSuggestionField(o: Extract<SealedOpening, { form: 'suggestion' }>, initiativeId: string): OpenedField {
  const doc = openedField(o.document, initiativeId);
  if (doc.state !== 'open') return doc;
  if (!doc.parent) return { state: 'unreadable' };
  const key = JSON.stringify([initiativeId, o.handle, o.authorKey, o.channel, doc.parent, o.history ?? null, o.frankingTags ?? null, o.sealed]);
  const known = suggestions.get(key);
  if (known) return known;
  const pending: OpenedField = { state: 'pending' };
  suggestions.set(key, pending);
  const document = {
    id: '', initiativeId, title: doc.text, body: '', version: 0, createdAt: '', updatedAt: '',
    textSealed: true as const, verifiedOnly: o.channel === 'verified', opened: 'open' as const, documentNonce: doc.parent,
  } as Document & { opened: 'open'; documentNonce: string };
  const suggestion = {
    id: '', documentId: '', suggesterUsername: null, suggesterName: null, suggesterHandle: o.handle, proposedBody: o.sealed,
    baseBody: null, note: null, baseVersion: 0, status: 'open', createdAt: o.history ?? '', resolvedAt: null, textSealed: true, authorKey: o.authorKey,
    ...(o.frankingTags ? { frankingTags: o.frankingTags } : {}),
  } as DocumentSuggestion;
  void openSuggestion(initiativeId, document, suggestion).then(
    (opened) => {
      if (suggestions.get(key) !== pending) return;
      suggestions.set(key, opened.opened === 'open' ? { state: 'open', text: opened.proposedBody } : { state: opened.opened === 'locked' ? 'locked' : 'unreadable' });
      suggestionsChanged();
    },
    () => {
      if (suggestions.get(key) !== pending) return;
      suggestions.set(key, { state: 'unreadable' });
      suggestionsChanged();
    },
  );
  return pending;
}

function anyHistory(all: readonly OpenedField[]): { history?: true } {
  return all.some((a) => a.state === 'open' && a.history === true) ? { history: true } : {};
}

// Each form opens as the screen showing it would. A display name counts only if it opens and matches the
// hash kept with it.
export function openedField(o: SealedOpening, initiativeId: string): OpenedField {
  switch (o.form) {
    case 'text': {
      let binding = o.binding ?? NO_BINDING;
      if (o.parentFrom) {
        const from = openedField(o.parentFrom, initiativeId);
        if (from.state !== 'open') return from;
        if (!from.parent) return { state: 'unreadable' };
        binding = { ...binding, parent: from.parent };
        if (o.frankingTag === undefined) {
          const opened = openedFieldText(o.sealed, o.purpose as TextPurpose, o.channel, binding);
          return opened.state === 'open'
            ? { state: 'open', text: opened.text, ...(opened.parent ? { parent: opened.parent } : {}), ...(opened.history || from.history ? { history: true as const } : {}) }
            : opened;
        }
      }
      const fieldLike = !o.parentFrom && o.frankingTag === undefined && (!o.binding || o.binding.author === '');
      const opened = fieldLike
        ? openedFieldText(o.sealed, o.purpose as TextPurpose, o.channel, binding)
        : openedText(o.sealed, o.purpose as TextPurpose, binding, o.frankingTag, o.channel);
      return opened.state === 'open'
        ? { state: 'open', text: opened.text, ...(opened.parent ? { parent: opened.parent } : {}), ...(opened.history ? { history: true as const } : {}) }
        : opened;
    }
    case 'list': {
      const all = o.items.map((item) => openedField(item, initiativeId));
      return firstNotOpen(all) ?? { state: 'open', text: all.map((a) => (a.state === 'open' ? a.text : '')).join(', '), ...anyHistory(all) };
    }
    case 'parts': {
      const all = o.parts.map((part) => ('form' in part ? openedField(part, initiativeId) : ({ state: 'open', text: part.text } as const)));
      return firstNotOpen(all) ?? { state: 'open', text: all.map((a) => (a.state === 'open' ? a.text : '')).join(''), ...anyHistory(all) };
    }
    case 'copy': {
      const names = Object.keys(o.sealedParams);
      const all = names.map((n) => openedField(o.sealedParams[n]!, initiativeId));
      const not = firstNotOpen(all);
      if (not) return not;
      const params: Record<string, string | number> = { ...o.params };
      names.forEach((n, i) => {
        const a = all[i]!;
        if (a.state === 'open') params[n] = a.text;
      });
      return { state: 'open', text: '', value: { key: o.key, params } as Copy, ...anyHistory(all) };
    }
    case 'name': {
      const opened = openedName({ handle: o.handle, sealed: o.sealed, hash: o.hash });
      if (opened.state === 'verified') return { state: 'open', text: opened.name };
      return opened.state === 'pending' || opened.state === 'locked' ? { state: opened.state } : { state: 'unreadable' };
    }
    case 'suggestion':
      return openedSuggestionField(o, initiativeId);
    case 'within': {
      const part = openedField(o.part, initiativeId);
      if (part.state !== 'open' || o.part.form !== 'text' || !o.text.includes(o.part.sealed)) return part.state === 'open' ? { state: 'unreadable' } : part;
      return { state: 'open', text: o.text.split(o.part.sealed).join(part.text), ...anyHistory([part]) };
    }
    case 'own-bookmark':
      return openedOwnBookmarkName(o.sealed, initiativeId, o.postId, o.channel);
    case 'post-label': {
      const opened = openedText(o.sealed, 'post-label', postLabelBinding(o.author, o.parent), undefined, 'all');
      if (opened.state !== 'open') return opened;
      const value = POST_LABEL_FIELDS[opened.text];
      return value ? { state: 'open', text: '', value } : { state: 'unreadable' };
    }
    case 'team': {
      const own = heldOwnPair(initiativeId);
      return openedTeamMessage(
        o.sealed, { initiativeId, thread: o.thread, author: o.author, ...(o.at ? { at: o.at } : {}) }, own ? { initiativeId, ...own } : null, o.side !== 'team', o.purpose ?? 'team-message',
        o.history !== undefined ? { createdAt: o.history, ...(o.frankingTag ? { frankingTag: o.frankingTag } : {}) } : null,
      );
    }
  }
}

export function useOpenedFields(): void {
  useOpenedTexts();
  useOwnBookmarkNames();
  useTeamKeys();
  useOpenedNames();
  useSyncExternalStore(
    (listener) => {
      suggestionListeners.add(listener);
      return () => suggestionListeners.delete(listener);
    },
    () => suggestionVersion,
  );
}
