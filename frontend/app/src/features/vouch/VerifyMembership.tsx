// Verifying a code-only membership from Settings: by email code, by sending words from the work address,
// or by a Google or Microsoft sign-in. The blinded request is made on this device.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ConfirmEmailField, Dialog, Field, TextInput, emailConfirmed } from '../../components/ui';
import { ApiError } from '../../api/client';
import { getSsoAvailability, sentCodeNewWords } from '../../api/auth';
import { buildSsoStartUrl } from '../../api/initiatives';
import { confirmMembershipEmail, confirmMembershipSent, startMembershipEmail, startMembershipSent } from '../../api/vouch';
import { SentCodeSteps, wordsLanguage } from '../sentCode/SentCodeSteps';
import { WaysChoice, type EmailWay } from '../sentCode/WaysChoice';
import { anonymously, holdRequests, keepDistance } from '../../api/quiet';
import type { VerificationMethod } from '../../api/types';
import { prepareMembershipRequest, type MembershipRequest } from './verify';
import { waitingVouchesKey } from './useAttachVouches';

type AccountMethod = Exclude<VerificationMethod, 'in_person'>;

export function VerifyMembership({
  initiativeId,
  method,
  methodName,
  domain,
  onClose,
}: {
  initiativeId: string;
  method: AccountMethod;
  methodName: string;
  domain: string | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const isSso = method !== 'email_code';
  const provider = method === 'sso_google' ? 'google' : 'microsoft';
  const providerLabel = method === 'sso_google' ? 'Google Workspace' : 'Microsoft 365';
  const ssoQuery = useQuery({ queryKey: ['sso-availability'], queryFn: getSsoAvailability, enabled: isSso, staleTime: 5 * 60_000 });
  const ssoUnavailable = isSso && (method === 'sso_google' ? ssoQuery.data?.google : ssoQuery.data?.microsoft) === false;

  const [step, setStep] = useState<'start' | 'code' | 'saved'>('start');
  const [way, setWay] = useState<EmailWay>('outbound');
  const [email, setEmail] = useState('');
  const [emailAgain, setEmailAgain] = useState('');
  const [code, setCode] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<MembershipRequest | null>(null);

  useEffect(() => holdRequests(), []);

  const say = (err: unknown) =>
    setError(
      err instanceof ApiError && err.code === 'identity_already_used'
        ? t('membership.verifiedAlreadyUsed')
        : t('verifyAndJoin.errorGeneric', { code: err instanceof ApiError ? err.code : 'unknown_error' }),
    );

  // The email and sent-words requests carry no session, keep a random distance from the account's last
  // request and are followed by a random hold. While this screen is open, for up to five minutes, requests
  // carrying the account are held.
  async function blindRequest(): Promise<MembershipRequest> {
    if (request.current) return request.current;
    await keepDistance();
    request.current = await anonymously(() => prepareMembershipRequest(initiativeId));
    return request.current;
  }

  // A Google or Microsoft sign-in leaves the page. The blinded request waits in this tab until it returns.
  async function continueWithProvider() {
    setError('');
    setBusy(true);
    try {
      const r = await blindRequest();
      r.keepForReturn();
      window.location.assign(buildSsoStartUrl({ provider, initiativeId, membership: { epoch: r.epoch, blindedMessage: r.blindedMessage } }));
    } catch (err) {
      say(err);
      setBusy(false);
    }
  }

  async function sendCode() {
    setError('');
    if (!email.trim()) {
      setError(t('verifyAndJoin.errorMissingEmail'));
      return;
    }
    if (!emailConfirmed(email, emailAgain)) {
      setError(t('emailConfirm.mismatch'));
      return;
    }
    setBusy(true);
    try {
      await blindRequest();
      const started = await anonymously(() => startMembershipEmail({ initiativeId, email: email.trim() }));
      setChallengeId(started.challengeId);
      setStep('code');
    } catch (err) {
      say(err);
    } finally {
      setBusy(false);
    }
  }

  async function confirmCode() {
    setError('');
    if (!code.trim()) {
      setError(t('verifyAndJoin.errorMissingCode'));
      return;
    }
    if (!challengeId) return;
    setBusy(true);
    try {
      const r = await blindRequest();
      const signed = await anonymously(() =>
        confirmMembershipEmail({ challengeId, code: code.trim(), epoch: r.epoch, blindedMessage: r.blindedMessage }),
      );
      if ((await r.finish(signed.signature)) !== 'saved') {
        setError(t('verifyAndJoin.errorGeneric', { code: 'verification_not_saved' }));
        return;
      }
      void queryClient.invalidateQueries({ queryKey: waitingVouchesKey(initiativeId) });
      setStep('saved');
    } catch (err) {
      say(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} fullScreen>
      <div className="mx-auto flex max-w-md flex-col gap-4 pt-2">
        <h2 className="font-display text-[17px] font-semibold">{t('membership.verifiedCta', { method: methodName })}</h2>
        {step === 'saved' ? (
          <p role="status" className="text-[15px] leading-relaxed">
            {t('membership.verifiedSaved')}
          </p>
        ) : (
          <>
            <p className="text-[13px] leading-relaxed text-muted">{t('membership.verifiedExplain')}</p>
            {error && (
              <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 text-sm">
                {error}
              </div>
            )}
            {isSso ? (
              ssoUnavailable ? (
                <p role="status" className="text-danger-fg text-[13px] leading-relaxed">
                  {t('verifyAndJoin.ssoUnavailable', { provider: providerLabel })}
                </p>
              ) : (
                <div>
                  <Button onClick={() => void continueWithProvider()} disabled={busy}>
                    {t('verifyAndJoin.ssoContinueCta', { provider: providerLabel })}
                  </Button>
                </div>
              )
            ) : step === 'start' && way === 'outbound' ? (
              <>
                <WaysChoice way={way} onChange={setWay} name="membership-way" />
                <SentCodeSteps
                  domain={domain ?? ''}
                  start={async (category) => {
                    await blindRequest();
                    return anonymously(() => startMembershipSent({ initiativeId, lang: wordsLanguage(i18n.language), category }));
                  }}
                  newWords={(params) => anonymously(() => sentCodeNewWords(params))}
                  confirm={async (challenge, message) => {
                    const r = await blindRequest();
                    const signed = await anonymously(() =>
                      confirmMembershipSent({ challengeId: challenge, ...message, epoch: r.epoch, blindedMessage: r.blindedMessage }),
                    );
                    if ((await r.finish(signed.signature)) !== 'saved') throw new ApiError(0, 'verification_not_saved');
                    void queryClient.invalidateQueries({ queryKey: waitingVouchesKey(initiativeId) });
                    setStep('saved');
                  }}
                  describeError={(code) => (code === 'identity_already_used' ? t('membership.verifiedAlreadyUsed') : null)}
                  keepAs={`membership:${initiativeId}`}
                />
              </>
            ) : step === 'start' ? (
              <>
                <WaysChoice way={way} onChange={setWay} name="membership-way" />
                <Field label={t('verifyAndJoin.emailLabel', { domain })} htmlFor="membership-email">
                  <TextInput
                    id="membership-email"
                    type="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('verifyAndJoin.emailPlaceholder', { domain })}
                  />
                </Field>
                <ConfirmEmailField id="membership-email-confirm" value={emailAgain} onChange={setEmailAgain} email={email} />
                <div>
                  <Button onClick={() => void sendCode()} disabled={busy}>
                    {busy ? t('verifyAndJoin.sendCodeCtaBusy') : t('verifyAndJoin.sendCodeCta')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <Field label={t('verifyAndJoin.codeLabel')} htmlFor="membership-code">
                  <TextInput
                    id="membership-code"
                    className="font-mono text-[18px] tracking-[3px] max-w-[14ch]"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder={t('verifyAndJoin.codePlaceholder')}
                  />
                </Field>
                <div>
                  <Button onClick={() => void confirmCode()} disabled={busy}>
                    {busy ? t('verifyAndJoin.confirmCtaBusy') : t('verifyAndJoin.confirmCta')}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        <div className="flex justify-end">
          <Button variant={step === 'saved' ? 'primary' : 'ghost'} onClick={onClose}>
            {t('common.closeAndBack')}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
