// In a group from before sealed messages, seals labels that were still readable to the server: each
// author's message labels with the group key, and the blocklist's labels with the room key.
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import {
  BLOCKLIST_LABEL_PAGE,
  OWN_LABEL_PAGE,
  getBlocklistLabelsForHistory,
  getOwnLabelsForHistory,
  sealBlocklistLabelsForHistory,
  sealOwnLabelsForHistory,
} from '../../api/history';
import { subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { subscribeRoomKeys } from '../../crypto/roomKeyStore';
import { sealText } from '../../crypto/postText';
import { labelBody } from '../feed/PostLabelChoice';
import { sealingKeys } from '../feed/sealedComposer';
import { historyMayBeSealed, writtenBefore } from './sealGroupHistory';

export function resetLabelSealing(): void {
  ownDone.clear();
  blocklistDone.clear();
}

const ownDone = new Set<string>();

// Only the author's own app seals their labels, as their composer seals a new one, and only labels written
// before sealing began.
export function OwnLabelSealing({ initiativeId, author }: { initiativeId: string; author: string | null }) {
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const [keysVersion, setKeysVersion] = useState(0);
  useEffect(() => subscribeGroupKeys(() => setKeysVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!subjectId || author === null || !historyMayBeSealed(initiativeId)) return;
    const run = `${initiativeId}|${subjectId}|${author}`;
    if (ownDone.has(run)) return;
    ownDone.add(run);
    void (async () => {
      const { items } = await getOwnLabelsForHistory(authFetch, initiativeId);
      const sealed: Array<{ postId: string; digest: string; sealed: string }> = [];
      for (const l of items) {
        if (!writtenBefore(l.createdAt)) continue;
        const body = await labelBody(initiativeId, l.label, author, l.parentId ?? undefined);
        if (!('labelSealed' in body)) return;
        sealed.push({ postId: l.postId, digest: l.digest, sealed: body.labelSealed });
      }
      for (let i = 0; i < sealed.length; i += OWN_LABEL_PAGE) {
        await sealOwnLabelsForHistory(authFetch, initiativeId, sealed.slice(i, i + OWN_LABEL_PAGE));
      }
      if (sealed.length > 0) void queryClient.invalidateQueries();
    })().catch(() => {
      ownDone.delete(run);
    });
  }, [authFetch, initiativeId, subjectId, author, keysVersion, queryClient]);

  return null;
}

const blocklistDone = new Set<string>();

// For the organizing team only: the blocklist's labels, sealed with the room key once it is on this
// device.
export function BlocklistLabelSealing({ initiativeId, enabled }: { initiativeId: string; enabled: boolean }) {
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const [keysVersion, setKeysVersion] = useState(0);
  useEffect(() => subscribeGroupKeys(() => setKeysVersion((v) => v + 1)), []);
  useEffect(() => subscribeRoomKeys(() => setKeysVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!enabled || !subjectId || !historyMayBeSealed(initiativeId)) return;
    let keys: ReturnType<typeof sealingKeys>;
    try {
      keys = sealingKeys(initiativeId, 'leads');
    } catch {
      return;
    }
    const run = `${initiativeId}|${subjectId}`;
    if (blocklistDone.has(run)) return;
    blocklistDone.add(run);
    void (async () => {
      const { items } = await getBlocklistLabelsForHistory(authFetch, initiativeId);
      const sealed: Array<{ id: string; digest: string; sealed: string }> = [];
      for (const l of items) {
        if (l.createdAt === null || !writtenBefore(l.createdAt)) continue;
        sealed.push({ id: l.id, digest: l.digest, sealed: await sealText(keys, { initiativeId, purpose: 'blocklist-label', channel: 'leads' }, l.text) });
      }
      for (let i = 0; i < sealed.length; i += BLOCKLIST_LABEL_PAGE) {
        await sealBlocklistLabelsForHistory(authFetch, initiativeId, sealed.slice(i, i + BLOCKLIST_LABEL_PAGE));
      }
      if (sealed.length > 0) void queryClient.invalidateQueries();
    })().catch(() => {
      blocklistDone.delete(run);
    });
  }, [authFetch, initiativeId, enabled, subjectId, keysVersion, queryClient]);

  return null;
}
