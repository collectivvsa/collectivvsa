// The button on a group's join page for joining with the code alone. It solves the join puzzle, asks for a
// signup token and passes it to the signup form.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/ui';
import { ApiError, describeError } from '../../api/client';
import { codeJoin, getJoinPuzzle } from '../../api/vouch';
import { formatNumber } from '../../i18n/dates';
import { solveJoinPuzzle } from './solvePuzzle';
import { waitingVouches } from './tokenStore';

export function CodeOnlyJoin({
  initiativeId,
  inviteEnding,
  inPerson,
  paused,
  onSignupToken,
}: {
  initiativeId: string;
  inviteEnding: string | null;
  inPerson: boolean;
  paused: boolean;
  onSignupToken: (token: string) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // A full group admits a phone that holds a vouch's one-time join pass. The pass is read from this device
  // and sent only after the group answered that it is full.
  async function join() {
    setMessage(null);
    setBusy(true);
    setSlow(false);
    try {
      const { slow: isSlow, ...puzzle } = await getJoinPuzzle(initiativeId, inviteEnding);
      setSlow(isSlow);
      const solved = await solveJoinPuzzle(puzzle);
      try {
        onSignupToken((await codeJoin(initiativeId, solved, inviteEnding)).signupToken);
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== 'initiative_full') throw err;
        const pass = (await waitingVouches(initiativeId)).find((v) => v.joinPass)?.joinPass;
        const limit = (err.body as { limit?: number } | null)?.limit ?? 3000;
        if (!pass) {
          setMessage(t(inPerson ? 'joinInitiative.fullInPerson' : 'joinInitiative.fullVerified', { limit: formatNumber(limit) }));
          return;
        }
        const { slow: again, ...second } = await getJoinPuzzle(initiativeId, inviteEnding);
        setSlow(again);
        onSignupToken((await codeJoin(initiativeId, await solveJoinPuzzle(second), inviteEnding, pass)).signupToken);
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'code_join_paused') setMessage(t('joinInitiative.paused'));
      else if (err instanceof ApiError && err.code === 'initiative_full') {
        setMessage(t(inPerson ? 'joinInitiative.fullInPerson' : 'joinInitiative.fullVerified', { limit: formatNumber(3000) }));
      } else setMessage(describeError(t, err, 'verifyAndJoin.errorGeneric'));
    } finally {
      setBusy(false);
      setSlow(false);
    }
  }

  return (
    <div className="mt-4">
      {message && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
          {message}
        </div>
      )}
      {paused ? (
        <p role="status" className="text-muted text-[13px]">{t('joinInitiative.paused')}</p>
      ) : (
        <>
          <Button onClick={join} disabled={busy}>
            {busy ? t('participantSignup.submitCtaBusy') : t('joinInitiative.submitCta')}
          </Button>
          {busy && slow && (
            <p role="status" aria-live="polite" className="text-muted text-[13px] mt-2">{t('joinInitiative.slow')}</p>
          )}
        </>
      )}
    </div>
  );
}
