// The join page for one group, from an invite link or a typed code. A visitor sees only the group's public
// preview, proves workplace access as the group requires or joins with the code alone where allowed, then
// picks a username and password.
import { useEffect, useRef, useState } from 'react';
import { AttestationFields, attestationsComplete, EMPTY_ATTESTATIONS, type AttestationState } from '../components/AttestationFields';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ConfirmEmailField, emailConfirmed, Field, TextInput } from '../components/ui';
import { IdentityPrivacyNote } from '../components/IdentityPrivacyNote';
import { WarningTip, WithWarning } from '../components/WarningTip';
import { NoteMark } from '../components/noteMarks';
import { ReadOverLink } from '../components/ReadOverLink';
import { cardMark } from '../components/cardMark';
import { ApiError, describeError } from '../api/client';
import { emailConfirm, emailStart, getSsoAvailability, sentCodeConfirm, sentCodeStart } from '../api/auth';
import { buildSsoStartUrl, getInitiativePreview } from '../api/initiatives';
import { usePolicyGate } from '../api/usePolicyVersion';
import { acknowledgeRecoveryCode, signup } from '../api/participants';
import type { EmailConfirmResult, SignupResult, SsoParticipantOutcome, VerificationMethod } from '../api/types';
import { forSignIn, newKeys } from '../crypto/memberCredential';
import { holdAfterSignIn } from '../crypto/memberKeys';
import { sealNameForSelf } from '../crypto/sealedUsername';
import { holdTypedName } from '../crypto/typedName';
import { captureInviteWordsFromLocation } from '../crypto/pendingInviteWords';
import { SentCodeSteps, wordsLanguage } from '../features/sentCode/SentCodeSteps';
import { WaysChoice, type EmailWay } from '../features/sentCode/WaysChoice';
import { CodeOnlyJoin } from '../features/vouch/CodeOnlyJoin';
import { RecoveryCodeCard } from '../components/RecoveryCodeCard';
import { useAuth } from '../auth/AuthContext';
import { parseInviteCode } from '../auth/signInIdentifier';
import { NAME_RULE, usernameHash } from '../crypto/usernameHash';

interface VerifyLocationState {
  ssoOutcome?: SsoParticipantOutcome;
}

function providerLabel(method: VerificationMethod): string {
  return method === 'sso_google' ? 'Google Workspace' : 'Microsoft 365';
}

export default function VerifyAndJoin() {
  const { code } = useParams<{ code: string }>();
  const { id: initiativeId, ending: inviteEnding } = parseInviteCode(code ?? '') ?? { id: (code ?? '').trim().toLowerCase(), ending: null };
  const withEnding = inviteEnding === null ? {} : { inviteEnding };
  // Invite words carried after the # of a join link are read once, kept in this tab's session storage for
  // the dashboard, and taken out of the address bar.
  useState(() => {
    if (initiativeId) captureInviteWordsFromLocation(initiativeId);
    return true;
  });
  const navigate = useNavigate();
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const { login } = useAuth();
  const [signedUp, setSignedUp] = useState<{ recoveryCode: string | null } | null>(null);

  // The public preview: the group's title, work domain, sign-in method and whether the code alone lets
  // someone join. Nothing about the group's activity.
  const { data: initiative, isLoading, isError, error: previewError } = useQuery({
    queryKey: ['initiative-preview', initiativeId, inviteEnding],
    queryFn: () => getInitiativePreview(initiativeId, inviteEnding),
    enabled: initiativeId.length > 0,
    retry: false,
  });

  const [signupToken, setSignupToken] = useState<string | null>(null);
  const [codeOnly, setCodeOnly] = useState(false);
  const takeCodeOnlyToken = (token: string) => {
    setCodeOnly(true);
    setSignupToken(token);
  };
  const [emailStep, setEmailStep] = useState<'start' | 'code'>('start');
  const [way, setWay] = useState<EmailWay>('outbound');
  const [email, setEmail] = useState('');
  const [emailAgain, setEmailAgain] = useState('');
  const ssoQuery = useQuery({
    queryKey: ['sso-availability'],
    queryFn: getSsoAvailability,
    staleTime: Infinity,
    retry: false,
  });
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [alreadyOrganizer, setAlreadyOrganizer] = useState(false);

  // The result of a work-account sign-in, handed back by the sign-in page, is read once, and a sign-up
  // token in it is removed from the history entry.
  const handledSsoOutcome = useRef(false);
  useEffect(() => {
    if (handledSsoOutcome.current) return;
    const outcome = (location.state as VerifyLocationState | null)?.ssoOutcome;
    if (!outcome) return;
    handledSsoOutcome.current = true;
    if (outcome.outcome !== 'existing') {
      navigate(`${location.pathname}${location.search}`, { replace: true, state: { ...(location.state as VerifyLocationState), ssoOutcome: undefined } });
    }
    if (outcome.outcome === 'organizer') {
      setAlreadyOrganizer(true);
    } else if (outcome.outcome === 'existing') {
      navigate('/participant/login', { state: { initiativeId: outcome.initiativeId }, replace: true });
    } else {
      setSignupToken(outcome.signupToken);
    }
  }, [location, navigate]);

  if (!initiativeId) {
    return null;
  }

  if (signedUp) {
    return <SignedUp initiativeId={initiativeId} initiativeTitle={initiative?.title ?? ''} recoveryCode={signedUp.recoveryCode} />;
  }

  if (isLoading) {
    return <Card>{t('verifyAndJoin.loading')}</Card>;
  }

  if (alreadyOrganizer) {
    return (
      <Card>
        <h1 className="font-display text-xl mb-2">{t('verifyAndJoin.alreadyOrganizerTitle')}</h1>
        <p className="text-muted text-sm mb-4">{t('verifyAndJoin.alreadyOrganizerBody')}</p>
        <Button onClick={() => navigate('/organizer/login', { state: { initiativeId } })}>
          {t('verifyAndJoin.alreadyOrganizerCta')}
        </Button>
      </Card>
    );
  }

  // An invite code that is not the group's current one shows nothing about the group, only where to find the
  // current one and that members sign in as before.
  if (previewError instanceof ApiError && previewError.code === 'invite_code_not_current') {
    return <NotCurrentCode initiativeId={initiativeId} />;
  }

  if (isError || !initiative) {
    const noSuchGroup = !previewError || (previewError instanceof ApiError && previewError.status === 404);
    return (
      <Card>
        <h1 className="sr-only">{t('joinInitiative.heading')}</h1>
        <p className="text-[15px] leading-relaxed mb-4">
          {noSuchGroup ? t('verifyAndJoin.noSuchGroup') : describeError(t, previewError, 'verifyAndJoin.errorGeneric')}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => navigate('/join')}>{t('joinInitiative.notCurrentRetry')}</Button>
          <Button variant="ghost" onClick={() => navigate('/')}>
            {t('joinInitiative.backCta')}
          </Button>
        </div>
      </Card>
    );
  }

  if (signupToken) {
    return (
      <SignupForm
        signupToken={signupToken}
        initiativeId={initiativeId}
        initiativeTitle={initiative.title}
        codeOnly={codeOnly}
        onDone={(result, holdKeys) => {
          if (result.accessToken) {
            login({ role: 'participant', initiativeId, accessToken: result.accessToken });
            void holdKeys?.().catch(() => undefined);
            setSignedUp({ recoveryCode: result.recoveryCode });
          } else {
            navigate('/participant/login', {
              state: { initiativeId, username: result.username, justSignedUp: true, recoveryCode: result.recoveryCode },
            });
          }
        }}
      />
    );
  }

  if (initiative.verificationMethod === 'in_person') {
    return (
      <Card>
        <div className="font-display text-xl font-semibold mb-4">{initiative.title}</div>
        <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 mb-4">
          <p className="font-semibold text-[14px] mb-1">{t('joinInitiative.unverifiedTitle')}</p>
          <p className="text-[13px] leading-snug">{t('joinInitiative.unverifiedBody')}</p>
        </div>
        <p className="text-muted text-[13px]">{t('joinInitiative.countsInPerson')}</p>
        <CodeOnlyJoin initiativeId={initiativeId} inviteEnding={inviteEnding} inPerson paused={initiative.codeJoinPaused === true} onSignupToken={takeCodeOnlyToken} />
      </Card>
    );
  }

  const isSso = initiative.verificationMethod !== 'email_code';

  function followProof(result: EmailConfirmResult) {
    if (result.outcome === 'organizer') {
      setAlreadyOrganizer(true);
    } else if (result.outcome === 'existing') {
      navigate('/participant/login', { state: { initiativeId } });
    } else {
      setSignupToken(result.signupToken);
    }
  }

  // An email group's member proves the work address one of two ways: the app sends a code to it, after the
  // address is typed twice and compared, or they send an everyday email from it with the words shown, and
  // the saved message is read on this device.
  async function requestCode() {
    setError('');
    const clean = email.trim();
    if (!clean) {
      setError(t('verifyAndJoin.errorMissingEmail'));
      return;
    }
    if (!emailConfirmed(email, emailAgain)) {
      setError(t('emailConfirm.mismatch'));
      return;
    }
    setBusy(true);
    try {
      const result = await emailStart({ initiativeId, email: clean, ...withEnding });
      setChallengeId(result.challengeId);
      setEmailStep('code');
    } catch (err) {
      setError(describeError(t, err, 'verifyAndJoin.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  async function confirmCode() {
    setError('');
    if (!codeInput.trim()) {
      setError(t('verifyAndJoin.errorMissingCode'));
      return;
    }
    if (!challengeId) return;
    setBusy(true);
    try {
      followProof(await emailConfirm({ challengeId, code: codeInput.trim() }));
    } catch (err) {
      if (err instanceof ApiError && err.code === 'identity_already_used') setError(t('membership.verifiedAlreadyUsed'));
      else setError(describeError(t, err, 'verifyAndJoin.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  // A Google or Microsoft group sends the browser to the server's sign-in start for that provider, with
  // the group's ID in the address. Where the invite code was changed, a ten-minute ticket goes with it, so
  // that this address does not carry the code's second part.
  async function continueWithSso() {
    const provider = initiative!.verificationMethod === 'sso_google' ? 'google' : 'microsoft';
    if (inviteEnding === null) {
      window.location.href = buildSsoStartUrl({ provider, initiativeId });
      return;
    }
    setError('');
    setBusy(true);
    try {
      const { joinTicket } = await getInitiativePreview(initiativeId, inviteEnding);
      window.location.href = buildSsoStartUrl({ provider, initiativeId, joinTicket });
    } catch (err) {
      setError(describeError(t, err, 'verifyAndJoin.errorGeneric'));
      setBusy(false);
    }
  }

  const ssoUnavailable =
    isSso
    && (initiative.verificationMethod === 'sso_google' ? ssoQuery.data?.google : ssoQuery.data?.microsoft) === false;

  const errorAlert = error && (
    <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">{error}</div>
  );

  const sentPanel = (
    <SentCodeSteps
      domain={initiative.domain}
      start={(category) => sentCodeStart({ initiativeId, lang: wordsLanguage(i18n.language), category, ...withEnding })}
      confirm={async (challenge, message) => followProof(await sentCodeConfirm({ challengeId: challenge, ...message }))}
      describeError={(code) => (code === 'identity_already_used' ? t('membership.verifiedAlreadyUsed') : null)}
      keepAs={`join:${initiativeId}`}
    />
  );
  const waysChoice = !isSso && emailStep === 'start' ? <WaysChoice way={way} onChange={setWay} name="join-way" /> : null;
  const sending = !isSso && way === 'outbound';

  const verifyField = !isSso &&
    (sending ? sentPanel : emailStep === 'start' ? (
      <>
        <Field label={t('verifyAndJoin.emailLabel', { domain: initiative.domain })} htmlFor="verify-email">
          <TextInput
            id="verify-email"
            type="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('verifyAndJoin.emailPlaceholder', { domain: initiative.domain })}
          />
        </Field>
        <ConfirmEmailField
          id="verify-email-confirm"
          value={emailAgain}
          onChange={setEmailAgain}
          email={email}
        />
      </>
    ) : (
      <Field label={t('verifyAndJoin.codeLabel')} htmlFor="verify-code">
        <TextInput
          id="verify-code"
          className="font-mono text-[18px] tracking-[3px] max-w-[14ch]"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={codeInput}
          onChange={(e) => setCodeInput(e.target.value)}
          placeholder={t('verifyAndJoin.codePlaceholder')}
        />
      </Field>
    ));

  const methodIntro = isSso ? (
    <WithWarning
      text={t('verifyAndJoin.ssoMethodIntro', { provider: providerLabel(initiative.verificationMethod) })}
      warning={<WarningTip tone="employer" heading={t('createInitiative.warnEmployerHeading')} line={t('createInitiative.warnSsoLine')} />}
    />
  ) : (
    t('verifyAndJoin.emailMethodIntroTwoWays')
  );

  const verifyAction = sending ? null : isSso && ssoUnavailable ? (
      <p role="status" className="text-danger-fg text-[13px] leading-relaxed">
        {t('verifyAndJoin.ssoUnavailable', { provider: providerLabel(initiative.verificationMethod) })}
      </p>
    ) : isSso ? (
      <Button onClick={() => void continueWithSso()} disabled={busy}>
        {t('verifyAndJoin.ssoContinueCta', { provider: providerLabel(initiative.verificationMethod) })}
      </Button>
    ) : emailStep === 'start' ? (
      <Button onClick={requestCode} disabled={busy}>
        {busy ? t('verifyAndJoin.sendCodeCtaBusy') : t('verifyAndJoin.sendCodeCta')}
      </Button>
    ) : (
      <Button onClick={confirmCode} disabled={busy}>
        {busy ? t('verifyAndJoin.confirmCtaBusy') : t('verifyAndJoin.confirmCta')}
      </Button>
    );

  const factoryMark = (
    <NoteMark
      name="factory"
      className="shrink-0"
      fill="var(--mark-neutral)"
      secondaryFill="var(--color-bg)"
      shadow="var(--mark-shadow)"
      {...cardMark('factory')}
    />
  );

  if (initiative.codeIsEnough) {
    const optionBox = 'border-2 border-border rounded-md p-4 shadow-[3px_3px_0_var(--color-border)] min-w-0';
    return (
      <>
      <WhatThisIs />
      <Card>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="min-w-0">
            <h1 className="font-display text-xl font-semibold mb-2">{initiative.title}</h1>
            <p className="text-[14px] leading-snug">{t('joinInitiative.twoWays')}</p>
          </div>
          {factoryMark}
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <section aria-labelledby="join-verified-heading" className={optionBox}>
            <h2 id="join-verified-heading" className="flex items-center gap-2 font-display text-base font-semibold mb-3">
              <NoteMark
                name="userCheckHat"
                size={36}
                className="shrink-0"
                fill="var(--mark-neutral)"
                secondaryFill="var(--color-gold)"
                tertiaryFill="var(--color-green)"
                quaternaryFill="var(--color-surface)"
                shadow="var(--mark-shadow)"
              />
              {t('joinInitiative.verifiedHeading')}
            </h2>
            {errorAlert}
            <p className="text-muted text-[13px] leading-snug">{methodIntro}</p>
            <p className="text-[13px] leading-snug mt-1 mb-4">{t('joinInitiative.verifiedFromStart')}</p>
            {waysChoice}
            {verifyField}
            <div className="mt-1">{verifyAction}</div>
            <IdentityPrivacyNote method={initiative.verificationMethod} sendingWords={sending} className="mt-4" />
          </section>

          <section aria-labelledby="join-unverified-heading" className={optionBox}>
            <h2 id="join-unverified-heading" className="flex items-center gap-2 font-display text-base font-semibold mb-3">
              <NoteMark
                name="eyeOff"
                size={36}
                className="shrink-0"
                fill="var(--mark-neutral)"
                secondaryFill="var(--mark-pale)"
                shadow="var(--mark-shadow)"
              />
              {t('joinInitiative.unverifiedHeading')}
            </h2>
            <p className="text-[13px] leading-snug">{t('joinInitiative.unverifiedNoSignIn')}</p>
            <p className="text-[13px] leading-snug mt-2">{t('joinInitiative.codeOnlyBody')}</p>
            <CodeOnlyJoin initiativeId={initiativeId} inviteEnding={inviteEnding} inPerson={false} paused={initiative.codeJoinPaused === true} onSignupToken={takeCodeOnlyToken} />
          </section>
        </div>
      </Card>
      </>
    );
  }

  return (
    <>
    <WhatThisIs />
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-semibold mb-2">{initiative.title}</h1>
          <p className="text-muted text-[13px]">{methodIntro}</p>
        </div>
        {factoryMark}
      </div>

      <div className="mt-4">
        {errorAlert}
        {waysChoice}
        {verifyField}
      </div>

      <IdentityPrivacyNote method={initiative.verificationMethod} sendingWords={sending} className="mt-3" />

      <div className="mt-4">{verifyAction}</div>
    </Card>
    </>
  );
}

function WhatThisIs() {
  const { t } = useTranslation();
  const link = 'font-mono text-[13px] text-teal underline underline-offset-2';
  return (
    <div className="mb-7">
      <p className="text-[15.5px] leading-relaxed text-text/85 max-w-[620px]">{t('joinInitiative.whatThisIs')}</p>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
        <ReadOverLink to="/tutorial" className={link}>
          {t('landing.tutorialLink')}
        </ReadOverLink>
        <ReadOverLink to="/privacy" className={link}>
          {t('landing.privacyLink')}
        </ReadOverLink>
        <ReadOverLink to="/what-your-employer-sees" className={link}>
          {t('landing.employerLink')}
        </ReadOverLink>
      </div>
    </div>
  );
}

function NotCurrentCode({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-semibold mb-2">{t('joinInitiative.notCurrentTitle')}</h1>
          <p className="text-[14px] leading-snug mb-4">{t('joinInitiative.notCurrentBody')}</p>
          <Button onClick={() => navigate('/join')}>{t('joinInitiative.notCurrentRetry')}</Button>
        </div>
        <NoteMark
          name="flyer"
          className="shrink-0"
          fill="var(--color-surface)"
          secondaryFill="var(--color-red)"
          tertiaryFill="var(--mark-quiet)"
          shadow="var(--mark-shadow)"
          {...cardMark('flyer')}
        />
      </div>
      <div className="mt-6 pt-4 border-t border-border/40 flex flex-wrap items-center gap-3">
        <p className="text-muted text-[13px]">{t('joinInitiative.notCurrentMember')}</p>
        <Button variant="secondary" onClick={() => navigate(`/participant/login/${initiativeId}`)}>{t('participantLogin.submitCta')}</Button>
      </div>
    </Card>
  );
}

// Choosing a username and password, with the three statements and the policy version, text digest and
// language this page showed.
function SignupForm({
  signupToken,
  initiativeId,
  initiativeTitle,
  codeOnly = false,
  onDone,
}: {
  signupToken: string;
  initiativeId: string;
  initiativeTitle: string;
  codeOnly?: boolean;
  onDone: (result: SignupResult, holdKeys?: () => Promise<void>) => void;
}) {
  const { t } = useTranslation();
  const { displayedVersion, displayedTextSha256, displayedLanguage, assentReady, isStale: policyStale } = usePolicyGate();
  const queryClient = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [attest, setAttest] = useState<AttestationState>(EMPTY_ATTESTATIONS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [activeToken, setActiveToken] = useState(signupToken);

  async function submit() {
    setError('');
    if (username.trim().length < 3 || password.length < 8) {
      setError(t('participantSignup.errorMissingFields'));
      return;
    }
    if (!NAME_RULE.test(username.trim())) {
      setError(t('participantUsername.errorInvalid'));
      return;
    }
    if (!attestationsComplete(attest)) {
      setError(t('attestations.required'));
      return;
    }
    if (!assentReady) {
      setError(t('attestations.preparing'));
      return;
    }
    if (policyStale) {
      setError(t('attestations.versionMismatch'));
      return;
    }
    setBusy(true);
    try {
      const name = username.trim();
      const assent = {
        ageAttested: attest.age,
        usAttested: attest.us,
        acceptTerms: attest.terms,
        acceptedPolicyVersion: displayedVersion,
        acceptedPolicyTextSha256: displayedTextSha256,
        acceptedPolicyLanguage: displayedLanguage,
      };
      // The password never leaves this browser: a sign-in value, a new key pair and a recovery code are
      // made here. The username is sent only as its hash, with a copy sealed to the member's own key.
      let token = activeToken;
      for (let attempt = 0; ; attempt += 1) {
        const derived = await forSignIn(initiativeId, name, password);
        const fresh = await newKeys(derived);
        try {
          const usernameSelf = await sealNameForSelf(name, fresh.privateKey, fresh.body.publicKey, initiativeId);
          const result = await signup({ signupToken: token, usernameHash: await usernameHash(initiativeId, name), credential: fresh.body, usernameSelf, ...assent });
          const holdKeys = () => {
            holdTypedName(initiativeId, result.participantId, name);
            return holdAfterSignIn({
              initiativeId,
              subjectId: result.participantId,
              lockKey: derived.lockKey,
              secondLock: derived.secondLock,
              purpose: 'password',
              keys: {
                publicKey: fresh.body.publicKey, privateKey: fresh.body.privateKeyByPassword,
                ...(fresh.body.second ? { second: { ...fresh.body.second, sealed: fresh.body.secondByPassword ?? null } } : {}),
              },
              unlockSecret: result.unlockSecret,
            });
          };
          onDone({ ...result, username: result.username ?? name, recoveryCode: fresh.recoveryCode }, holdKeys);
          return;
        } catch (err) {
          const reissued = err instanceof ApiError ? (err.body as { signupToken?: unknown } | null)?.signupToken : undefined;
          if (err instanceof ApiError && (err.code === 'stale_salt' || err.code === 'recovery_selector_taken')
            && typeof reissued === 'string' && attempt < 2) {
            token = reissued;
            setActiveToken(reissued);
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'username_taken') {
        const reissued = (err.body as { signupToken?: unknown } | null)?.signupToken;
        if (typeof reissued === 'string') setActiveToken(reissued);
      }
      if (err instanceof ApiError
        && (err.code === 'policy_version_mismatch' || err.code === 'policy_assent_incomplete')) {
        void queryClient.invalidateQueries({ queryKey: ['policy-version'] });
        setError(t('attestations.versionMismatch'));
      } else {
        setError(describeError(t, err, 'participantSignup.errorGeneric'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h1 className="font-display text-xl font-semibold mb-1">{initiativeTitle}</h1>
      {codeOnly ? <div className="mb-4" /> : <p className="text-muted text-[13px] mb-5">{t('participantSignup.intro')}</p>}
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-4 text-sm">{error}</div>
      )}
      <Field label={t('participantSignup.usernameLabel')} htmlFor="signup-username">
        <TextInput
          id="signup-username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder={t('participantSignup.usernamePlaceholder')}
        />
      </Field>
      <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 mb-4 text-[13px]">
        {t('participantSignup.usernameWarning')}
      </div>
      <Field label={t('participantSignup.passwordLabel')} htmlFor="signup-password">
        <TextInput id="signup-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <div className="mt-5">
        <AttestationFields value={attest} onChange={setAttest} version={displayedVersion} />
      </div>
      <Button onClick={submit} disabled={busy}>
        {busy ? t('participantSignup.submitCtaBusy') : t('participantSignup.submitCta')}
      </Button>
    </Card>
  );
}

// Shown once after joining: the recovery code made in this browser. Saying it was saved is recorded on the
// server, so Settings stops asking.
function SignedUp({
  initiativeId,
  initiativeTitle,
  recoveryCode,
}: {
  initiativeId: string;
  initiativeTitle: string;
  recoveryCode: string | null;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { authFetch } = useAuth();
  const [saved, setSaved] = useState(false);

  return (
    <Card>
      <div className="font-display text-xl font-semibold mb-1">{initiativeTitle}</div>
      <p className="text-muted text-[13px] mb-4">{t('participantSignup.created')}</p>
      {recoveryCode && (
        <RecoveryCodeCard
          code={recoveryCode}
          onAcknowledge={
            saved
              ? undefined
              : () => {
                  setSaved(true);
                  void acknowledgeRecoveryCode(authFetch, initiativeId).catch(() => undefined);
                }
          }
        />
      )}
      <Button onClick={() => navigate(`/participant/${initiativeId}`)}>{t('participantSignup.continueCta')}</Button>
    </Card>
  );
}
