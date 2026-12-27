// The page for creating a group: its title, the employer's domain, how members verify, whether a union
// already exists, and the three statements. A group with work-account verification is saved only once the
// organizer proves that domain.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AttestationFields, attestationsComplete, EMPTY_ATTESTATIONS, type AttestationState } from '../components/AttestationFields';
import { useTranslation } from 'react-i18next';
import { Mark } from '../components/marks';
import { NoteMark } from '../components/noteMarks';
import { cardMark } from '../components/cardMark';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Card, ConfirmEmailField, CopyRow, emailConfirmed, Field, TextInput, Tip } from '../components/ui';
import { RecoveryCodeCard } from '../components/RecoveryCodeCard';
import { IdentityPrivacyNote } from '../components/IdentityPrivacyNote';
import { MethodComparison } from '../components/MethodComparison';
import { WarningTip, WithWarning } from '../components/WarningTip';
import { useAuth } from '../auth/AuthContext';
import { ApiError, describeError } from '../api/client';
import {
  buildSsoStartUrl,
  confirmOrganizerEmail,
  confirmOrganizerSent,
  createInitiativeDraft,
  getInitiative,
  startOrganizerEmail,
  startOrganizerSent,
  acknowledgeOrganizerRecoveryCode,
} from '../api/initiatives';
import { WaysChoice, type EmailWay } from '../features/sentCode/WaysChoice';
import { SentCodeSteps, wordsLanguage } from '../features/sentCode/SentCodeSteps';
import { getSsoAvailability, getWorkplaceProviders, sentCodeNewWords } from '../api/auth';
import { usePolicyGate } from '../api/usePolicyVersion';
import type { VerificationMethod } from '../api/types';
import { createDocument, listDocuments } from '../api/documents';
import { newDocumentText, untilGroupKeyHeld } from '../features/documents/sealedDocuments';
import { isDomain, normalizeDomain } from '../lib/domain';
import { forgetCreateForm, rememberCreateForm, takeCreateForm } from './createResume';
import { createInPersonInitiative } from '../api/vouch';
import { createWithBrowserKey, startGroupKey, type CreatedWithKey } from '../auth/organizerCreate';
import { inviteWords } from '../crypto/inviteWords';

type CreateMethod = VerificationMethod;

const METHODS: CreateMethod[] = ['email_code', 'sso_google', 'sso_microsoft', 'in_person'];

type UnionAnswer = 'unset' | 'no' | 'yes';

interface CreatedNotice {
  initiativeId: string;
  organizerKey: string;
  recoveryCode: string;
  inviteWords?: string;
}

interface PendingEmail {
  challengeId: string;
  email: string;
}

interface PendingSent {
  draftToken: string;
  domain: string;
}

interface CreateLocationState {
  ssoError?: string;
  createdNotice?: CreatedWithKey;
}

function Step({
  n,
  heading,
  mark,
  cornerMark,
  wideOnPhone = false,
  children,
  below,
}: {
  n: string;
  heading: string;
  mark?: ReactNode;
  cornerMark?: ReactNode;
  wideOnPhone?: boolean;
  children: ReactNode;
  below?: ReactNode;
}) {
  const head = (
    <h2
      className={`font-display font-bold text-[17px] leading-snug flex items-baseline gap-3 ${
        cornerMark ? 'sm:pr-24' : ''
      }`}
    >
      <span className="font-mono text-teal text-[15px]">{n}</span>
      <span>{heading}</span>
    </h2>
  );
  return (
    <section
      className={`border-2 border-border rounded-[4px] bg-surface p-5 sm:p-6 shadow-[6px_6px_0_var(--color-border)] ${
        cornerMark ? 'relative' : ''
      }`}
    >
      {cornerMark && (
        <div className="float-right ml-3 sm:float-none sm:ml-0 sm:absolute sm:top-6 sm:right-6">{cornerMark}</div>
      )}
      {mark && wideOnPhone ? (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4">
          <div className="min-w-0">{head}</div>
          <div className="sm:row-span-2">{mark}</div>
          <div className="min-w-0 mt-4 col-span-2 sm:col-span-1">{children}</div>
        </div>
      ) : mark ? (
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <div className="min-w-0">
            {head}
            <div className="mt-4">{children}</div>
          </div>
          {mark}
        </div>
      ) : (
        <>
          {head}
          <div className={`mt-4 ${cornerMark ? 'clear-right sm:clear-none' : ''}`}>{children}</div>
        </>
      )}
      {below && <div className="mt-4">{below}</div>}
    </section>
  );
}

export default function CreateInitiative() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { login, session, authFetch } = useAuth();
  const { displayedVersion, displayedTextSha256, displayedLanguage, assentReady, isStale: policyStale } = usePolicyGate();
  const queryClient = useQueryClient();

  const ssoError = (location.state as CreateLocationState | null)?.ssoError ?? null;
  const [resumed] = useState(() => (ssoError ? takeCreateForm() : null));

  const [title, setTitle] = useState(resumed?.title ?? '');
  const [domain, setDomain] = useState(resumed?.domain ?? '');
  const [hasUnion, setHasUnion] = useState<UnionAnswer>((resumed?.hasUnion as UnionAnswer) ?? 'unset');
  const ssoQuery = useQuery({
    queryKey: ['sso-availability'],
    queryFn: getSsoAvailability,
    staleTime: Infinity,
    retry: false,
  });
  const available = (m: CreateMethod): boolean => {
    if (m === 'email_code' || m === 'in_person') return true;
    return (m === 'sso_google' ? ssoQuery.data?.google : ssoQuery.data?.microsoft) !== false;
  };
  const lookupDomain = isDomain(normalizeDomain(domain)) ? normalizeDomain(domain) : null;
  // Once the domain field holds a domain, the server is asked whether that employer appears to use
  // Microsoft. The answer only adds a hint and never removes a method.
  const providersQuery = useQuery({
    queryKey: ['workplace-providers', lookupDomain],
    queryFn: () => getWorkplaceProviders(lookupDomain!),
    enabled: lookupDomain !== null,
    staleTime: Infinity,
    retry: false,
  });
  const detectedMicrosoft = providersQuery.data?.microsoft === true;

  const [methodChoice, setMethodChoice] = useState<CreateMethod | null>((resumed?.method as CreateMethod) ?? null);
  const setMethod = setMethodChoice;
  const method: CreateMethod = methodChoice ?? METHODS.find(available) ?? 'email_code';
  const [email, setEmail] = useState('');
  const [emailAgain, setEmailAgain] = useState('');
  const [attest, setAttest] = useState<AttestationState>(
    resumed ? { age: resumed.age, us: resumed.us, terms: resumed.terms } : EMPTY_ATTESTATIONS,
  );
  const [codeIsEnough, setCodeIsEnough] = useState(resumed?.codeIsEnough === true);
  const offerCodeAlone = method !== 'in_person';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<PendingEmail | null>(null);
  const [pendingSent, setPendingSent] = useState<PendingSent | null>(null);
  const [way, setWay] = useState<EmailWay>('outbound');
  const sendingWords = method === 'email_code' && way === 'outbound';
  const emailField = (
    <div>
      <Field label={t('createInitiative.emailLabel')} htmlFor="create-email">
        <TextInput
          id="create-email"
          type="email"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t('createInitiative.emailPlaceholder')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <ConfirmEmailField id="create-email-confirm" value={emailAgain} onChange={setEmailAgain} email={email} />
    </div>
  );
  // The success screen's organizer key and recovery code, kept in this page's memory. When a Google or
  // Microsoft sign-in hands them over, they are then removed from the history entry.
  const [notice, setNotice] = useState<CreatedNotice | null>(
    (location.state as CreateLocationState | null)?.createdNotice ?? null,
  );

  useEffect(() => {
    const state = location.state as CreateLocationState | null;
    if (state?.createdNotice) navigate(`${location.pathname}${location.search}`, { replace: true, state: { ...state, createdNotice: undefined } });
  }, [location.state, location.pathname, location.search, navigate]);

  useEffect(() => {
    if (notice) forgetCreateForm();
  }, [notice]);

  // Each new group gets one starter document in the organizer's language, sealed with the group key once
  // this browser holds it. It is never written unsealed.
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    const initiativeId = notice?.initiativeId;
    const token = session?.accessToken;
    if (!initiativeId || !token || seededFor.current === initiativeId) return;
    seededFor.current = initiativeId;
    void (async () => {
      try {
        const existing = await listDocuments(authFetch, initiativeId);
        if (existing.length > 0) return;
        const summary = await getInitiative(initiativeId, authFetch).catch(() => null);
        const texts = {
          title: t('starterDocument.title'),
          body: t(
            summary?.codeIsEnough === true ? 'starterDocument.bodyCodeAlone' : 'starterDocument.body',
          ),
        };
        if (!(await untilGroupKeyHeld(initiativeId))) return;
        await createDocument(authFetch, initiativeId, await newDocumentText(initiativeId, 'all', texts));
      } catch {
      }
    })();
  }, [notice?.initiativeId, session?.accessToken, authFetch, t]);

  // Every method but in person first saves a draft: title, domain, method, union answer, the code-alone
  // choice, the three statements and the policy version, digest and language shown. The organizer then
  // proves the domain.
  async function submit() {
    setError('');
    if (hasUnion === 'unset') return;
    const cleanTitle = title.trim();
    if (method === 'in_person') {
      await submitInPerson(cleanTitle);
      return;
    }
    const cleanDomain = normalizeDomain(domain);
    if (!cleanTitle || !cleanDomain) {
      setError(t('createInitiative.errorMissingFields'));
      return;
    }
    if (!isDomain(cleanDomain)) {
      setError(t('createInitiative.errorDomainShape'));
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
      const { draftToken } = await createInitiativeDraft({
        title: cleanTitle,
        domain: cleanDomain,
        verificationMethod: method,
        hasExistingUnion: hasUnion === 'yes',
        ...(offerCodeAlone && codeIsEnough ? { codeIsEnough: true as const } : {}),
        ageAttested: attest.age,
        usAttested: attest.us,
        acceptTerms: attest.terms,
        acceptedPolicyVersion: displayedVersion,
        acceptedPolicyTextSha256: displayedTextSha256,
        acceptedPolicyLanguage: displayedLanguage,
      });

      if (method === 'sso_google' || method === 'sso_microsoft') {
        rememberCreateForm({
          title: cleanTitle,
          domain: cleanDomain,
          method,
          hasUnion,
          age: attest.age,
          us: attest.us,
          terms: attest.terms,
          codeIsEnough,
        });
        const provider = method === 'sso_google' ? 'google' : 'microsoft';
        window.location.href = buildSsoStartUrl({ provider, draftToken });
        return;
      }

      if (sendingWords) {
        setPendingSent({ draftToken, domain: cleanDomain });
        return;
      }

      const cleanEmail = email.trim().toLowerCase();
      if (!emailConfirmed(email, emailAgain)) {
        setError(t('emailConfirm.mismatch'));
        setBusy(false);
        return;
      }
      if (!cleanEmail.includes('@')) {
        setError(t('createInitiative.errorMissingEmail'));
        setBusy(false);
        return;
      }
      const { challengeId } = await startOrganizerEmail({ draftToken, email: cleanEmail });
      setPending({ challengeId, email: cleanEmail });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'domain_mismatch') {
        setError(t('createInitiative.errorDomainMismatch'));
      } else if (err instanceof ApiError && err.code === 'code_not_sent') {
        setError(t('createInitiative.errorCodeNotSent'));
      } else if (err instanceof ApiError
        && (err.code === 'policy_version_mismatch' || err.code === 'policy_assent_incomplete')) {
        void queryClient.invalidateQueries({ queryKey: ['policy-version'] });
        setError(t('attestations.versionMismatch'));
      } else {
        setError(describeError(t, err, 'createInitiative.errorGeneric'));
      }
    } finally {
      setBusy(false);
    }
  }

  // A group without work-account verification is created in one step, with the organizer key and recovery
  // code made in this browser.
  async function submitInPerson(cleanTitle: string) {
    if (!cleanTitle) {
      setError(t('createInitiative.errorMissingFields'));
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
      const { result, holdKeys } = await createWithBrowserKey((organizerCredential) => createInPersonInitiative({
        organizerCredential,
        title: cleanTitle,
        hasExistingUnion: hasUnion === 'yes',
        ageAttested: attest.age,
        usAttested: attest.us,
        acceptTerms: attest.terms,
        acceptedPolicyVersion: displayedVersion,
        acceptedPolicyTextSha256: displayedTextSha256,
        acceptedPolicyLanguage: displayedLanguage,
      }));
      login({ role: 'organizer', initiativeId: result.initiativeId, accessToken: result.accessToken });
      await holdKeys().catch(() => undefined);
      setNotice({ initiativeId: result.initiativeId, organizerKey: result.organizerKey, recoveryCode: result.recoveryCode });
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'policy_version_mismatch' || err.code === 'policy_assent_incomplete')) {
        void queryClient.invalidateQueries({ queryKey: ['policy-version'] });
        setError(t('attestations.versionMismatch'));
      } else {
        setError(describeError(t, err, 'createInitiative.errorGeneric'));
      }
    } finally {
      setBusy(false);
    }
  }

  const inPerson = method === 'in_person';

  // Once the group exists, its first group key and invite words are made in this browser and shown with
  // the organizer key and code.
  const noticeId = notice?.initiativeId ?? null;
  const noticeHasWords = Boolean(notice?.inviteWords);
  useEffect(() => {
    if (!noticeId || noticeHasWords || !session) return;
    let cancelled = false;
    void startGroupKey(authFetch, noticeId, session.accessToken).then((secret) => {
      if (cancelled || !secret) return;
      const words = inviteWords(secret, i18n.language.startsWith('es') ? 'es' : 'en').join(' ');
      setNotice((n) => (n && n.initiativeId === noticeId ? { ...n, inviteWords: words } : n));
    });
    return () => {
      cancelled = true;
    };
  }, [noticeId, noticeHasWords, session, authFetch, i18n.language]);

  if (notice) {
    return (
      <OrganizerCreatedNotice
        notice={notice}
        onContinue={() => {
          void acknowledgeOrganizerRecoveryCode(authFetch, notice.initiativeId).catch(() => undefined);
          navigate(`/organizer/${notice.initiativeId}`);
        }}
      />
    );
  }

  const onCreated = (result: CreatedWithKey, holdKeys?: () => Promise<void>) => {
    login({ role: 'organizer', initiativeId: result.initiativeId, accessToken: result.accessToken });
    void holdKeys?.().catch(() => undefined);
    setNotice({
      initiativeId: result.initiativeId,
      organizerKey: result.organizerKey,
      recoveryCode: result.recoveryCode,
    });
  };

  if (pending) {
    return (
      <OrganizerEmailVerify
        email={pending.email}
        challengeId={pending.challengeId}
        onVerified={onCreated}
        onStartOver={() => {
          setPending(null);
          setError('');
        }}
      />
    );
  }

  if (pendingSent) {
    return (
      <OrganizerSentVerify
        draftToken={pendingSent.draftToken}
        domain={pendingSent.domain}
        onVerified={onCreated}
        onStartOver={() => {
          setPendingSent(null);
          setError('');
        }}
        onOtherWay={() => {
          setPendingSent(null);
          setWay('inbound');
          setError('');
        }}
      />
    );
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => navigate('/')}
        className="inline-flex items-center gap-1.5 font-mono text-[13px] text-teal underline underline-offset-2 mb-6 bg-transparent border-0 p-0 cursor-pointer"
      >
        {t('createInitiative.backCta')}
      </button>

      <p className="font-mono text-[12px] uppercase tracking-wide text-teal mb-2">{t('app.name')}</p>
      <h1
        className="font-display font-bold leading-[1.1] tracking-tight mb-3"
        style={{ fontSize: 'clamp(24px, 4vw, 34px)' }}
      >
        {t('createInitiative.heading')}
      </h1>
      <p className="text-[15.5px] leading-relaxed text-text/85 mb-8">
        {t(inPerson ? 'createInitiative.introInPerson' : 'createInitiative.intro')}
      </p>

      {ssoError && !notice && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
          {ssoError === 'domain_mismatch' && resumed?.method === 'sso_microsoft'
            ? t('createInitiative.ssoRefusedMicrosoft')
            : ssoError === 'domain_mismatch'
              ? t('createInitiative.ssoRefusedGoogle', { domain: resumed?.domain ?? '' })
              : ssoError === 'invalid_tenant' || ssoError === 'tenant_mismatch'
                ? t('createInitiative.ssoRefusedMicrosoft')
                : t('createInitiative.ssoRefusedOther')}
        </div>
      )}

      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-5">
        <Step
          n="01"
          heading={t('createInitiative.stepWorkplace')}
          wideOnPhone
          mark={
            <NoteMark
              name="factory"
              className="shrink-0"
              fill="var(--mark-neutral)"
              secondaryFill="var(--color-bg)"
              shadow="var(--mark-shadow)"
              {...cardMark('factory')}
            />
          }
        >
          <Field label={t('createInitiative.titleLabel')} htmlFor="create-title">
            <TextInput
              id="create-title"
              placeholder={t('createInitiative.titlePlaceholder')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          {inPerson && <p className="text-muted text-[12px] leading-snug -mt-2 mb-3">{t('createInitiative.inPersonTitleHint')}</p>}
          {!inPerson && (
          <Field label={t('createInitiative.domainLabel')} htmlFor="create-domain">
            <TextInput
              id="create-domain"
              className="font-mono"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t('createInitiative.domainPlaceholder')}
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
            />
          </Field>
          )}
        </Step>

        <Step
          n="02"
          heading={t('existingUnion.question')}
          mark={
            <NoteMark
              name="handshake"
              className="shrink-0"
              fill="var(--mark-neutral)"
              secondaryFill="var(--color-gold)"
              shadow="var(--mark-shadow)"
              {...cardMark('handshake')}
            />
          }
          below={
            hasUnion === 'yes' ? (
              <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 text-sm leading-relaxed">
                {t('existingUnion.caution')}
              </div>
            ) : undefined
          }
        >
          <fieldset>
            <legend className="sr-only">{t('existingUnion.question')}</legend>
            <div className="flex gap-3 flex-wrap">
              {(['no', 'yes'] as const).map((a) => (
                <label
                  key={a}
                  htmlFor={`union-${a}`}
                  className={`font-body font-semibold text-sm px-5 py-2 rounded-md border-2 cursor-pointer transition-transform ${
                    hasUnion === a
                      ? 'border-gold bg-gold/15 text-text shadow-[2px_2px_0_var(--color-border)] translate-x-px translate-y-px'
                      : 'border-border text-muted shadow-[3px_3px_0_var(--color-border)] hover:-translate-x-px hover:-translate-y-px'
                  }`}
                >
                  <input
                    id={`union-${a}`}
                    type="radio"
                    name="hasUnion"
                    className="sr-only"
                    checked={hasUnion === a}
                    onChange={() => setHasUnion(a)}
                  />
                  {t(`existingUnion.${a}`)}
                </label>
              ))}
            </div>
          </fieldset>
        </Step>

        <Step
          n="03"
          heading={t('createInitiative.methodLabel')}
          cornerMark={
            <NoteMark
              name="lock"
              className="shrink-0"
              fill="var(--mark-neutral)"
              shadow="var(--mark-shadow)"
              {...cardMark('lock')}
            />
          }
          below={
            <>
              <IdentityPrivacyNote method={method} sendingWords={sendingWords} className="mt-4" />
              {inPerson && (
                <ul className="list-disc pl-5 mt-4 flex flex-col gap-1.5 text-[13px] leading-snug">
                  <li>{t('createInitiative.inPersonPoint1')}</li>
                  <li>{t('createInitiative.inPersonPoint2')}</li>
                  <li>{t('createInitiative.inPersonPoint3')}</li>
                </ul>
              )}
            </>
          }
        >
          <fieldset>
            <legend className="sr-only">{t('createInitiative.methodLabel')}</legend>
            <GroupedMethods
              method={method}
              setMethod={setMethod}
              available={available}
              detectedMicrosoft={detectedMicrosoft}
              lookupDomain={lookupDomain}
              emailWays={
                <>
                  <WaysChoice
                    way={way}
                    onChange={setWay}
                    name="create-way"
                    legend={t('createInitiative.emailLabel')}
                  />
                  <p className="text-muted text-[12px] leading-snug">{t('createInitiative.blocklistNote')}</p>
                  {!sendingWords && emailField}
                </>
              }
            />
            <MethodComparison className="mt-3" />
            {lookupDomain !== null && (
              <p className="text-muted text-[12px] mt-2 max-w-[640px]">{t('createInitiative.methodDetectHint')}</p>
            )}
          </fieldset>

          {offerCodeAlone && (
            <div className="mt-4">
              <label htmlFor="create-code-is-enough" className="flex items-start gap-2 text-[13px] text-text cursor-pointer">
                <input
                  id="create-code-is-enough"
                  type="checkbox"
                  checked={codeIsEnough}
                  onChange={(e) => setCodeIsEnough(e.target.checked)}
                  className="mt-0.5 accent-gold"
                />
                <span>
                  <WithWarning
                    text={t('organizerManage.joining.codeIsEnoughLabel')}
                    warning={<WarningTip tone="outsiders" heading={t('createInitiative.warnInPersonHeading')} line={t('createInitiative.warnCodeAloneLine')} />}
                  />
                </span>
              </label>
              <p className="text-muted text-[12px] leading-snug mt-1 ml-6">{t('organizerManage.joining.codeIsEnoughHint')}</p>
              <p className="text-muted text-[12px] leading-snug mt-1 ml-6">{t('createInitiative.codeIsEnoughLater')}</p>
              {codeIsEnough && method === 'email_code' && (
                <p className="text-muted text-[12px] leading-snug mt-1 ml-6">{t('organizerManage.joining.confirmBlocklist')}</p>
              )}
            </div>
          )}

        </Step>

        <Step
          n="04"
          heading={t('attestations.legend')}
          mark={
            <NoteMark
              name="contract"
              className="shrink-0"
              fill="var(--color-bg)"
              secondaryFill="var(--mark-neutral)"
              shadow="var(--mark-shadow)"
              {...cardMark('contract')}
            />
          }
        >
          <div className="[&_legend]:sr-only">
            <AttestationFields value={attest} onChange={setAttest} version={displayedVersion} />
          </div>
          <Button onClick={submit} disabled={busy || hasUnion === 'unset'}>
            {busy ? t('createInitiative.submitCtaBusy') : t('createInitiative.submitCta')}
          </Button>
        </Step>
      </div>
    </div>
  );
}

const isSso = (m: CreateMethod) => m === 'sso_google' || m === 'sso_microsoft';

function GroupedMethods({
  method,
  setMethod,
  available,
  detectedMicrosoft,
  lookupDomain,
  emailWays,
}: {
  method: CreateMethod;
  setMethod: (m: CreateMethod) => void;
  available: (m: CreateMethod) => boolean;
  detectedMicrosoft: boolean;
  lookupDomain: string | null;
  emailWays: ReactNode;
}) {
  const { t } = useTranslation();
  const [ssoPick, setSsoPick] = useState<CreateMethod | null>(null);
  const ssoAvailable = available('sso_google') || available('sso_microsoft');
  const ssoDefault: CreateMethod =
    ssoPick && available(ssoPick)
      ? ssoPick
      : detectedMicrosoft && available('sso_microsoft')
        ? 'sso_microsoft'
        : available('sso_google')
          ? 'sso_google'
          : 'sso_microsoft';
  const optionClass = (chosen: boolean) =>
    `flex items-start gap-3 rounded-md cursor-pointer border-2 transition-transform ${
      chosen
        ? 'border-gold shadow-[2px_2px_0_var(--color-border)] translate-x-px translate-y-px'
        : 'border-border shadow-[3px_3px_0_var(--color-border)] hover:-translate-x-px hover:-translate-y-px'
    }`;
  const nested = 'mt-3 ml-3 sm:ml-6 pl-3 sm:pl-4 border-l-2 border-gold/60';
  const unavailable = <div className="text-danger-fg text-[12px] mt-1">{t('createInitiative.methodUnavailable')}</div>;

  const top = (
    m: CreateMethod,
    id: string,
    label: string,
    hint: string,
    { chosen, disabled = false, onPick, extra, mark, warn, main = false }: {
      chosen: boolean;
      disabled?: boolean;
      onPick: () => void;
      extra?: ReactNode;
      mark?: ReactNode;
      warn?: ReactNode;
      main?: boolean;
    },
  ) => (
    <label key={m} htmlFor={id} className={`${optionClass(chosen)} ${main ? 'p-4 sm:mr-24' : 'p-3.5'}`}>
      <input
        id={id}
        type="radio"
        name="verificationMethod"
        checked={chosen}
        disabled={disabled}
        onChange={onPick}
        className="mt-1 accent-gold"
      />
      {mark}
      <div className="min-w-0">
        <div className={`text-text ${main ? 'text-[16px] font-semibold' : 'text-sm font-medium'}`}>
          <WithWarning text={label} warning={warn} />
        </div>
        <div className={`leading-snug mt-0.5 ${main ? 'text-text/85 text-[13px]' : 'text-muted text-[12px]'}`}>{hint}</div>
        {extra}
      </div>
    </label>
  );

  return (
    <div className="flex flex-col gap-3">
      <div>
        {top('email_code', 'method-email_code', t('createInitiative.methodEmailSentLabel'), t('createInitiative.methodEmailSentHint'), {
          chosen: method === 'email_code',
          onPick: () => setMethod('email_code'),
          main: true,
          mark: (
            <NoteMark name="letter" size={40} className="shrink-0 -my-1" fill="var(--mark-solo)" />
          ),
        })}
        {method === 'email_code' && <div className={nested}>{emailWays}</div>}
      </div>

      <div>
        {top('sso_google', 'method-sso', t('createInitiative.methodSsoLabel'), t('createInitiative.methodSsoHint'), {
          chosen: isSso(method),
          disabled: !ssoAvailable,
          onPick: () => setMethod(ssoDefault),
          warn: <WarningTip tone="employer" heading={t('createInitiative.warnEmployerHeading')} line={t('createInitiative.warnSsoLine')} />,
          extra: (
            <>
              {!ssoAvailable && unavailable}
              {detectedMicrosoft && available('sso_microsoft') && (
                <div className="text-success-fg text-[12px] mt-1">{t('createInitiative.methodDetectedMicrosoft', { domain: lookupDomain })}</div>
              )}
            </>
          ),
        })}
        {isSso(method) && (
          <fieldset className={`${nested} flex flex-col gap-2.5 sm:grid sm:grid-cols-2`}>
            <legend className="sr-only">{t('createInitiative.methodSsoLabel')}</legend>
            {(['sso_google', 'sso_microsoft'] as const).map((m) => (
              <label key={m} htmlFor={`method-${m}`} className={`${optionClass(method === m)} p-3`}>
                <input
                  id={`method-${m}`}
                  type="radio"
                  name="sso-provider"
                  checked={method === m}
                  disabled={!available(m)}
                  onChange={() => {
                    setSsoPick(m);
                    setMethod(m);
                  }}
                  className="mt-1 accent-gold"
                />
                <div className="min-w-0">
                  <div className="text-text text-sm font-medium">{t(`createInitiative.compare.methods.${m === 'sso_google' ? 'google' : 'microsoft'}`)}</div>
                  {!available(m) && unavailable}
                </div>
              </label>
            ))}
          </fieldset>
        )}
      </div>

      {top('in_person', 'method-in_person', t('createInitiative.methodInPersonLabel'), t('createInitiative.methodInPersonHint'), {
        chosen: method === 'in_person',
        onPick: () => setMethod('in_person'),
        warn: <WarningTip tone="outsiders" heading={t('createInitiative.warnInPersonHeading')} line={t('createInitiative.warnInPersonLine')} />,
      })}
    </div>
  );
}

// Entering the code sent to the organizer's work email finishes the create. It goes to the server with the
// organizer credential made in this browser.
function OrganizerEmailVerify({
  email,
  challengeId,
  onVerified,
  onStartOver,
}: {
  email: string;
  challengeId: string;
  onVerified: (result: CreatedWithKey, holdKeys?: () => Promise<void>) => void;
  onStartOver: () => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function verify() {
    setError('');
    setBusy(true);
    try {
      const { result, holdKeys } = await createWithBrowserKey((organizerCredential) =>
        confirmOrganizerEmail({ challengeId, code: code.trim(), organizerCredential }));
      onVerified(result, holdKeys);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'incorrect_code') {
        setError(t('organizerEmailVerify.errorBadCode'));
      } else if (
        err instanceof ApiError &&
        (err.code === 'invalid_or_expired_challenge' ||
          err.code === 'too_many_attempts' ||
          err.code === 'invalid_or_expired_draft')
      ) {
        setError(t('organizerEmailVerify.errorExpired'));
      } else {
        setError(describeError(t, err, 'organizerEmailVerify.errorGeneric'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <div className="font-display text-xl font-semibold mb-1">{t('organizerEmailVerify.heading')}</div>
      <p className="text-muted text-[13px] mb-5">{t('organizerEmailVerify.body', { email })}</p>

      {error && <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">{error}</div>}

      <Field label={t('organizerEmailVerify.codeLabel')} htmlFor="verify-code">
        <TextInput
          id="verify-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          className="font-mono text-[18px] tracking-[3px] max-w-[14ch]"
          placeholder={t('organizerEmailVerify.codePlaceholder')}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </Field>
      <div className="flex flex-wrap gap-3">
        <Button onClick={verify} disabled={busy || code.trim().length === 0}>
          {busy ? t('organizerEmailVerify.submitCtaBusy') : t('organizerEmailVerify.submitCta')}
        </Button>
        <Button variant="ghost" onClick={onStartOver}>
          {t('organizerEmailVerify.backCta')}
        </Button>
      </div>
    </Card>
  );
}

// Or the organizer sends an everyday email from the work address with the words shown. The saved message
// is read on this device, and the check of it finishes the create.
function OrganizerSentVerify({
  draftToken,
  domain,
  onVerified,
  onStartOver,
  onOtherWay,
}: {
  draftToken: string;
  domain: string;
  onVerified: (result: CreatedWithKey, holdKeys?: () => Promise<void>) => void;
  onStartOver: () => void;
  onOtherWay: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [draftGone, setDraftGone] = useState(false);

  async function watchDraft<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_or_expired_draft') setDraftGone(true);
      throw err;
    }
  }

  return (
    <Card>
      <div className="font-display text-xl font-semibold mb-1">{t('organizerEmailVerify.heading')}</div>
      <p className="text-muted text-[13px] mb-5">{t('organizerEmailVerify.sentBody')}</p>
      {draftGone ? (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
          {t('organizerEmailVerify.errorDraftExpired')}
        </div>
      ) : (
        <SentCodeSteps
          domain={domain}
          start={(category) => watchDraft(() => startOrganizerSent({ draftToken, lang: wordsLanguage(i18n.language), category }))}
          newWords={(params) => watchDraft(() => sentCodeNewWords(params))}
          confirm={async (challengeId, message) => {
            const { result, holdKeys } = await watchDraft(() =>
              createWithBrowserKey((organizerCredential) => confirmOrganizerSent({ challengeId, ...message, organizerCredential })));
            onVerified(result, holdKeys);
          }}
          describeError={(code) => (code === 'invalid_or_expired_draft' ? t('organizerEmailVerify.errorDraftExpired') : null)}
          onOtherWay={onOtherWay}
        />
      )}
      <div className="mt-2">
        <Button variant="ghost" onClick={onStartOver}>
          {t('organizerEmailVerify.backCta')}
        </Button>
      </div>
    </Card>
  );
}

// The mark beside the invite code and the organizer key that says these two are what the organizer signs
// in with. It opens on a tap, a press or a hover.
function SignInMark() {
  const { t } = useTranslation();
  const heading = t('organizerCreatedNotice.signInMarkHeading');
  return (
    <Tip
      trigger={<Mark name="login" className="h-4 w-auto" />}
      triggerLabel={heading}
      triggerClassName="mark-lift inline-flex align-[-3px] ml-1.5 border-0 bg-transparent p-0 cursor-pointer"
      heading={heading}
      lines={[t('organizerCreatedNotice.signInMarkLine')]}
    />
  );
}

// The screen shown once after a group is created, in two parts: the invite code and unlock words to share
// with coworkers, and the organizer key and recovery code to keep private.
function OrganizerCreatedNotice({ notice, onContinue }: { notice: CreatedNotice; onContinue: () => void }) {
  const { t } = useTranslation();
  return (
    <Card>
      <div className="flex items-center gap-2 mb-4">
        <Mark name="lock" className="h-6 w-auto shrink-0" />
        <div className="font-display text-xl font-semibold">{t('organizerCreatedNotice.heading')}</div>
      </div>
      <section aria-labelledby="created-share-heading" className="mb-6">
        <h2 id="created-share-heading" className="font-display text-[16px] font-semibold mb-1">{t('organizerCreatedNotice.shareHeading')}</h2>
        <p className="text-muted text-[13px] mb-4">{t('organizerCreatedNotice.shareBody')}</p>
        <Field label={<WithWarning text={t('organizerCreatedNotice.inviteCodeLabel')} warning={<SignInMark />} />}>
          <CopyRow value={notice.initiativeId} />
        </Field>
        {notice.inviteWords && (
          <Field label={t('inviteWords.label')}>
            <p className="text-muted text-[12px] leading-relaxed mb-2">{t('organizerCreatedNotice.inviteWordsNote')}</p>
            <CopyRow value={notice.inviteWords} />
          </Field>
        )}
      </section>
      <section aria-labelledby="created-private-heading" className="pt-5 border-t border-border">
        <h2 id="created-private-heading" className="font-display text-[16px] font-semibold mb-1">{t('organizerCreatedNotice.privateHeading')}</h2>
        <p className="text-muted text-[13px] mb-4">{t('organizerCreatedNotice.privateBody')}</p>
        <Field label={<WithWarning text={t('organizerCreatedNotice.organizerKeyLabel')} warning={<SignInMark />} />}>
          <CopyRow value={notice.organizerKey} />
        </Field>
        <RecoveryCodeCard code={notice.recoveryCode} variant="organizer" />
        <p className="text-muted text-[12px] leading-relaxed mb-5">
          {t('organizerCreatedNotice.recoveryCodeNote')}
        </p>
      </section>
      <Button onClick={onContinue}>{t('organizerCreatedNotice.continueCta')}</Button>
    </Card>
  );
}
