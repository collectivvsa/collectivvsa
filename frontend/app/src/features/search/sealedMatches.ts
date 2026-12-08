// Matches a search batch's end-to-end encrypted messages on this device. The server returns them
// unmatched, whatever the term, and this app opens each with the keys it holds and matches it here.
import type { SearchMatch, SearchPage } from '../../api/search';
import { heldSession } from '../../crypto/groupKeyStore';
import { heldRoomKeys } from '../../crypto/roomKeyStore';
import { heldVerifiedKeys } from '../../crypto/verifiedKeyStore';
import { postBinding, postWords, type PostWordsPurpose } from '../../crypto/postBinding';
import { openText, type TextBinding, type TextChannel } from '../../crypto/postText';
import { matchesNeedle, snippetAround } from '../../lib/searchMatch';

// Each opens with the key of the channel searched, under its own author and place, as the feed opens it.
// One that does not open is counted as not searched. A poll's options are matched only once its question
// opens.
export async function withSealedMatches(initiativeId: string, page: SearchPage, query: string, channel: TextChannel = 'all'): Promise<SearchPage> {
  const sealed = page.sealed ?? [];
  if (sealed.length === 0) return page;
  const held = heldSession();
  const keys = !held || held.initiativeId !== initiativeId
    ? null
    : channel === 'all'
      ? held.keys
      : channel === 'leads' ? heldRoomKeys(initiativeId, held.subjectId) : heldVerifiedKeys(initiativeId, held.subjectId);
  const found: SearchMatch[] = [];
  let unopened = 0;
  const open = (text: string, purpose: PostWordsPurpose | 'poll-question' | 'poll-option', binding: TextBinding, frankingTag?: string) =>
    keys ? openText(keys, { initiativeId, purpose, channel, binding }, text, frankingTag) : Promise.resolve(null);
  for (const message of sealed) {
    const binding: TextBinding = postBinding(message);
    const words = message.field === 'question' ? { purpose: 'poll-question' as const, binding } : postWords(message);
    const opened = await open(message.contentSealed, words.purpose, words.binding, message.frankingTag ?? '');
    if (!opened?.ok) {
      unopened += 1;
      continue;
    }
    if (matchesNeedle(opened.text, query)) {
      found.push({ id: message.id, createdAt: message.createdAt, field: message.field ?? 'content', snippet: snippetAround(opened.text, query), ...(message.historySealed ? { historySealed: true as const } : {}) });
      continue;
    }
    for (const [place, option] of (opened.parent ? (message.optionsSealed ?? []) : []).entries()) {
      const label = await open(option, 'poll-option', { ...binding, place: String(place), parent: opened.parent }, message.historySealed ? (message.optionTags?.[place] ?? '') : undefined);
      if (label?.ok && matchesNeedle(label.text, query)) {
        found.push({ id: message.id, createdAt: message.createdAt, field: 'option', snippet: snippetAround(label.text, query), ...(message.historySealed ? { historySealed: true as const } : {}) });
        break;
      }
    }
  }
  const matches = [...page.matches, ...found].sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1));
  return { ...page, matches, unopened };
}
