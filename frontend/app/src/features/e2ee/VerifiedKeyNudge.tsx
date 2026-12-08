// A card on a verified member's dashboard saying their app still needs the Verified chat key, which takes
// them to the word check. It only reads this member's own key state, and tells the organizing team
// nothing.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { decodeTokenClaims } from '../../api/accessTokenClaims';
import { getVerifiedKeys, type VerifiedKeyState } from '../../api/verifiedKeys';
import { heldGroupKeys, subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { subscribeVerifiedKeys } from '../../crypto/verifiedKeyStore';

const LOOK_EVERY_MS = 30_000;
const QUIET_LOOK_EVERY_MS = 120_000;

export function VerifiedKeyNudge({ initiativeId, onCompare }: { initiativeId: string; onCompare: () => void }) {
  const { t } = useTranslation();
  const { authFetch, session } = useAuth();
  const queryClient = useQueryClient();
  const subjectId = session ? (decodeTokenClaims(session.accessToken)?.sub ?? null) : null;
  const [, setRound] = useState(0);
  useEffect(() => subscribeGroupKeys(() => setRound((r) => r + 1)), []);
  useEffect(
    () => subscribeVerifiedKeys(() => void queryClient.invalidateQueries({ queryKey: ['verified-key-nudge', initiativeId] })),
    [queryClient, initiativeId],
  );
  const hasGroupKey = !!(subjectId && heldGroupKeys(initiativeId, subjectId)?.size);
  const query = useQuery({
    queryKey: ['verified-key-nudge', initiativeId],
    queryFn: () => getVerifiedKeys(authFetch, initiativeId),
    enabled: hasGroupKey,
    refetchInterval: (q) => (q.state.data && needsVerifiedKey(q.state.data) ? LOOK_EVERY_MS : QUIET_LOOK_EVERY_MS),
  });
  if (!hasGroupKey || !query.data || !needsVerifiedKey(query.data)) return null;
  return (
    <Card className="mb-4" role="status" data-testid="verified-key-nudge">
      <div className="font-display text-[15px] font-semibold mb-2">{t('verifiedKeyNudge.heading')}</div>
      <p className="mb-3 text-[13px] leading-relaxed text-muted">{t('verifiedKeyNudge.body')}</p>
      <Button onClick={onCompare}>{t('roomKeyCheck.compareCta')}</Button>
    </Card>
  );
}

export function needsVerifiedKey(s: VerifiedKeyState): boolean {
  return !s.lead && s.liveEpochs.length > 0 && !s.grants.some((g) => s.liveEpochs.includes(g.epoch));
}
