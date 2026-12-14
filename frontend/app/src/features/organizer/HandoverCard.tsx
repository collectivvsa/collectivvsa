// On the organizer's Manage tab: offering the organizer seat to an accepted co-organizer, listed by name,
// or withdrawing the offer. The organizer chooses a member password here, so they can still sign in after
// the seat moves.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Dialog, Field, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { sealingLockedMessage } from '../feed/composerError';
import {
  getOrganizerHandover,
  offerOrganizerHandover,
  updateOrganizerUsername,
  withdrawOrganizerHandover,
} from '../../api/initiatives';
import { formatDateTime } from '../../i18n/dates';
import { outgoingMemberKey } from '../../auth/organizerSeat';
import { organizerCodeNeedsKey, ORGANIZER_KEY_INCORRECT } from '../../auth/organizerRecovery';
import { participantPrelogin } from '../../api/auth';
import { ON_RECORD, shownName, useOpenedNames } from '../../crypto/openedNames';
import { useSealOwnName } from '../e2ee/useMyName';

const USERNAME_RULE = /^[a-zA-Z0-9_.-]{3,32}$/;
const POLL_MS = 5 * 60 * 1000;
export const HANDOVER_CARD_ID = 'handover-card';

export function HandoverCard({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const sealOwn = useSealOwnName(initiativeId);
  useOpenedNames();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();

  const state = useQuery({
    queryKey: ['organizer-handover', initiativeId],
    queryFn: () => getOrganizerHandover(authFetch, initiativeId),
    refetchInterval: POLL_MS,
    retry: false,
  });

  const [toHandle, setToHandle] = useState('');
  const [stayCoOrganizer, setStayCoOrganizer] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [organizerKey, setOrganizerKey] = useState('');
  const needsKey = useQuery({
    queryKey: ['organizer-code-needs-key', initiativeId],
    queryFn: () => organizerCodeNeedsKey(authFetch, initiativeId),
    staleTime: Infinity,
  });
  const askKey = needsKey.data === true;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const cardRef = useRef<HTMLDivElement>(null);

  const data = state.data;
  const candidates = data?.candidates ?? [];
  const chosen = candidates.find((c) => c.handle === toHandle);
  const chosenName = chosen ? shownName(chosen.name, chosen.username, chosen.handle) ?? chosen.handle : '';
  const needsName = data?.hasDisplayName === false;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['organizer-handover', initiativeId] });
    void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
  };

  function describe(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.code === 'username_taken') return t('handover.errorNameTaken');
      if (err.code === 'invalid_username') return t('handover.errorNameInvalid');
      if (err.code === 'already_offered') return t('handover.errorAlreadyOffered');
      if (err.code === 'not_a_co_organizer') return t('handover.errorNotCoOrganizer');
      if (err.code === 'display_name_required') return t('handover.errorNameRequired');
      if (err.code === 'initiative_frozen') return t('handover.errorFrozen');
      if (err.code === ORGANIZER_KEY_INCORRECT) return t('organizerRecoveryCode.regenerateErrorKey');
    }
    return sealingLockedMessage(t, err) ?? describeError(t, err, 'handover.errorGeneric');
  }

  function review() {
    setError('');
    if (!chosen) {
      setError(t('handover.errorPickSomeone'));
      return;
    }
    if (needsName && !USERNAME_RULE.test(displayName.trim())) {
      setError(t('handover.errorNameInvalid'));
      return;
    }
    if (password.length < 8) {
      setError(t('handover.errorPasswordShort'));
      return;
    }
    if (password !== passwordAgain) {
      setError(t('handover.errorPasswordsDiffer'));
      return;
    }
    if (askKey && !organizerKey.trim()) {
      setError(t('organizerRecoveryCode.regenerateErrorKey'));
      return;
    }
    setConfirming(true);
  }

  // The offer sends the co-organizer's handle, whether the organizer stays on as a co-organizer, the new
  // password's derived values with their own key locked under it, and the organizer key's sign-in value as
  // proof. Neither the password nor the key is sent.
  async function confirmOffer() {
    setBusy(true);
    setError('');
    try {
      if (needsName) await updateOrganizerUsername(authFetch, initiativeId, displayName.trim(), await sealOwn(displayName.trim()));
      if (askKey) {
        const salt = needsName
          ? (await participantPrelogin({ initiativeId, username: displayName.trim() })).salt
          : data?.outgoingSalt;
        if (!salt) throw new ApiError(409, 'stale_salt');
        const outgoing = await outgoingMemberKey(authFetch, initiativeId, { organizerKey: organizerKey.trim(), password, salt });
        await offerOrganizerHandover(authFetch, initiativeId, { toHandle, stayCoOrganizer, outgoing });
      } else {
        throw new ApiError(409, 'not_on_new_scheme');
      }
      setOrganizerKey('');
      setPassword('');
      setPasswordAgain('');
      setConfirming(false);
      await queryClient.invalidateQueries({ queryKey: ['organizer-handover', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['initiative', initiativeId] });
      requestAnimationFrame(() => {
        try {
          cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch {
        }
      });
    } catch (err) {
      setConfirming(false);
      setError(describe(err));
      refresh();
    } finally {
      setBusy(false);
    }
  }

  async function withdraw() {
    setBusy(true);
    setError('');
    try {
      await withdrawOrganizerHandover(authFetch, initiativeId);
      refresh();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'initiative_frozen' ? t('handover.errorFrozenWithdraw') : describe(err),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card id={HANDOVER_CARD_ID} ref={cardRef}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div>
          <div className="font-display text-base font-semibold mb-1">{t('handover.heading')}</div>
          <p className="text-muted text-xs mb-4">{t('handover.body')}</p>
          {error && (
            <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">
              {error}
            </div>
          )}

          {data?.offer ? (
            <div>
              <p className="text-sm mb-1">
                {t('handover.pendingOffer', {
                  name: shownName(data.offer.toName, data.offer.to, ON_RECORD) ?? '',
                  when: formatDateTime(new Date(data.offer.expiresAt)),
                })}
              </p>
              <p className="text-muted text-xs mb-4">
                {data.offer.stayCoOrganizer ? t('handover.pendingStay') : t('handover.pendingLeave')}
              </p>
              <Button variant="secondary" onClick={() => void withdraw()} disabled={busy}>
                {busy ? t('handover.withdrawBusy') : t('handover.withdrawCta')}
              </Button>
            </div>
          ) : data && candidates.length === 0 ? (
            <p className="text-sm">{t('handover.noCandidates')}</p>
          ) : data ? (
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy) review();
              }}
            >
              <fieldset className="mb-4">
                <legend className="font-mono text-text text-[11px] font-semibold tracking-[0.5px] uppercase block mb-1.5">
                  {t('handover.toLabel')}
                </legend>
                <div className="flex flex-col gap-1.5">
                  {candidates.map((c) => (
                    <label key={c.handle} className="flex items-center gap-2 text-sm">
                      <input
                        type="radio"
                        name={`handover-to-${initiativeId}`}
                        checked={toHandle === c.handle}
                        onChange={() => setToHandle(c.handle)}
                      />
                      <span>{shownName(c.name, c.username, c.handle) ?? t('handover.noDisplayName', { handle: c.handle })}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-start gap-2 text-sm mb-4">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={stayCoOrganizer}
                  onChange={(e) => setStayCoOrganizer(e.target.checked)}
                />
                <span>{t('handover.stayLabel')}</span>
              </label>
              {needsName && (
                <Field label={t('handover.nameLabel')} htmlFor="handover-name">
                  <TextInput
                    id="handover-name"
                    autoComplete="username"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                  />
                </Field>
              )}
              {needsName && <p className="text-muted text-xs -mt-2 mb-4">{t('handover.nameNote')}</p>}
              <Field label={t('handover.passwordLabel')} htmlFor="handover-password">
                <TextInput
                  id="handover-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
              <Field label={t('handover.passwordAgainLabel')} htmlFor="handover-password-again">
                <TextInput
                  id="handover-password-again"
                  type="password"
                  autoComplete="new-password"
                  value={passwordAgain}
                  onChange={(e) => setPasswordAgain(e.target.value)}
                />
              </Field>
              <p className="text-muted text-xs mb-4">{t('handover.passwordNote')}</p>
              {askKey && (
                <Field label={t('organizerNotify.keyLabel')} htmlFor="handover-organizer-key">
                  <TextInput
                    id="handover-organizer-key"
                    type="password"
                    autoComplete="current-password"
                    value={organizerKey}
                    onChange={(e) => setOrganizerKey(e.target.value)}
                  />
                </Field>
              )}
              {askKey && <p className="text-muted text-xs mb-4">{t('handover.organizerKeyNote')}</p>}
              <Button type="submit" disabled={busy}>
                {t('handover.offerCta')}
              </Button>
            </form>
          ) : null}
        </div>
        <NoteMark
          name="handshake"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          shadow="var(--mark-shadow)"
          {...cardMark('handshake')}
        />
      </div>

      <Dialog open={confirming} onClose={() => !busy && setConfirming(false)}>
        <div className="text-[13px] mb-4">
          {t('handover.confirmBody', { name: chosenName })}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => void confirmOffer()} disabled={busy}>
            {busy ? t('handover.confirmBusy') : t('handover.confirmCta')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy} autoFocus>
            {t('handover.cancelCta')}
          </Button>
        </div>
      </Dialog>
    </Card>
  );
}
