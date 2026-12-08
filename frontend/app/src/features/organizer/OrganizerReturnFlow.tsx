// For a former organizer replaced while away, signing in with their retired organizer key: a request to
// rejoin the group as a member. The organizers see the request and can stop it during the wait.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button, ConfirmEmailField, Field, TextInput, emailConfirmed } from '../../components/ui';
import { ApiError, describeError } from '../../api/client';
import {
  confirmReturnEmail,
  startReturnEmail,
  type ReturnMethod,
  type ReturnStatus,
} from '../../api/auth';
import { buildSsoStartUrl } from '../../api/initiatives';
import { formatDateTime } from '../../i18n/dates';
import { openReturn, returnStatus } from '../../auth/organizerSeat';
import type { RetiredKeyProof } from '../../api/auth';

const USERNAME_RULE = /^[a-zA-Z0-9_.-]{3,32}$/;

// The retired key stays in this page's memory and is proved by a value derived from it. Proving the work
// account sends the work address typed here, for a code to be sent to it, or goes through Google or
// Microsoft.
export function OrganizerReturnFlow({
  initiativeId,
  organizerKey,
  memberLogin,
  onBack,
}: {
  initiativeId: string;
  organizerKey: string;
  memberLogin: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [status, setStatus] = useState<(ReturnStatus & { keys?: { publicKey: string; privateKeyByKey: string } }) | null>(null);
  const [step, setStep] = useState<'choose' | 'workEmail' | 'workCode' | 'contactSent' | 'done'>('choose');
  const [returnRef, setReturnRef] = useState('');
  const [method, setMethod] = useState<ReturnMethod | ''>('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [email, setEmail] = useState('');
  const [emailAgain, setEmailAgain] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [code, setCode] = useState('');
  const [done, setDone] = useState<{ eligibleAt: string; username: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [proof, setProof] = useState<RetiredKeyProof | null>(null);

  useEffect(() => {
    if (memberLogin) return;
    let cancelled = false;
    returnStatus(initiativeId, organizerKey)
      .then(({ status: s, proof: p }) => {
        if (cancelled) return;
        setStatus(s);
        setProof(p);
        if (s.request?.status === 'awaiting_proof' && s.request.method === 'work' && s.workProof === 'email_code') {
          setReturnRef(s.request.id);
          setStep('workEmail');
        }
      })
      .catch((err) => {
        if (!cancelled) setError(describeError(t, err, 'organizerReturn.errorGeneric'));
      });
    return () => {
      cancelled = true;
    };
  }, [initiativeId, organizerKey, memberLogin, t]);

  function describe(err: unknown): string {
    if (err instanceof ApiError) {
      const left = (err.body as { attemptsLeft?: number } | null)?.attemptsLeft;
      switch (err.code) {
        case 'identity_mismatch':
          return t('organizerReturn.errorIdentityMismatch', { count: left ?? 0 });
        case 'attempts_exhausted':
          return t('organizerReturn.errorExhausted');
        case 'already_pending':
          return t('organizerReturn.errorAlreadyPending');
        case 'username_taken':
          return t('organizerReturn.errorNameTaken');
        case 'invalid_username':
          return t('organizerReturn.errorNameInvalid');
        case 'initiative_frozen':
          return t('organizerReturn.errorFrozen');
        case 'domain_mismatch':
          return t('organizerReturn.errorDomain');
        case 'incorrect_code':
          return t('organizerReturn.errorCode');
        case 'invalid_or_expired_challenge':
        case 'too_many_attempts':
        case 'invalid_or_expired_return':
          return t('organizerReturn.errorExpired');
        case 'too_many_requests':
          return t('organizerReturn.errorTooMany');
        default:
          break;
      }
    }
    return describeError(t, err, 'organizerReturn.errorGeneric');
  }

  if (memberLogin) {
    return (
      <div>
        <div className="font-display text-xl font-semibold mb-3">{t('organizerReturn.replacedHeading')}</div>
        <p className="text-sm mb-5">{t('organizerReturn.hasLoginBody')}</p>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => navigate('/participant/login', { state: { initiativeId } })}>
            {t('organizerReturn.memberSignInCta')}
          </Button>
          <Button variant="ghost" onClick={onBack}>{t('organizerReturn.backCta')}</Button>
        </div>
      </div>
    );
  }

  const header = (
    <>
      <div className="font-display text-xl font-semibold mb-3">{t('organizerReturn.replacedHeading')}</div>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
          {error}
        </div>
      )}
    </>
  );

  if (!status) return header;

  if (done || status.request?.status === 'pending') {
    const eligibleAt = done?.eligibleAt ?? status.request?.eligibleAt ?? '';
    const name = done?.username ?? status.username;
    return (
      <div>
        {header}
        <ReturnPendingBody eligibleAt={eligibleAt} username={name} />
        <div className="flex flex-wrap gap-3 mt-5">
          <Button onClick={() => navigate('/participant/login', { state: { initiativeId, username: name ?? undefined } })}>
            {t('organizerReturn.memberSignInCta')}
          </Button>
        </div>
      </div>
    );
  }

  if (status.attemptsLeft === 0) {
    return (
      <div>
        {header}
        <p className="text-sm mb-5">{t('organizerReturn.exhaustedBody')}</p>
        <Button variant="ghost" onClick={onBack}>{t('organizerReturn.backCta')}</Button>
      </div>
    );
  }

  if (step === 'contactSent') {
    return (
      <div>
        {header}
        <p className="text-sm mb-5">{t('organizerReturn.contactSentBody', { days: status.waits.verifiedDays })}</p>
        <Button variant="ghost" onClick={() => setStep('choose')}>{t('organizerReturn.startOverCta')}</Button>
      </div>
    );
  }

  if (step === 'workEmail' || step === 'workCode') {
    return (
      <div>
        {header}
        <p className="text-sm mb-4">{t('organizerReturn.workEmailIntro')}</p>
        {step === 'workEmail' ? (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              if (!emailConfirmed(email, emailAgain)) {
                setError(t('emailConfirm.mismatch'));
                return;
              }
              setBusy(true);
              setError('');
              startReturnEmail({ returnRef, email: email.trim() })
                .then((r) => {
                  setChallengeId(r.challengeId);
                  setStep('workCode');
                })
                .catch((err) => setError(describe(err)))
                .finally(() => setBusy(false));
            }}
          >
            <Field label={t('organizerReturn.workEmailLabel')} htmlFor="return-work-email">
              <TextInput
                id="return-work-email"
                type="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <ConfirmEmailField id="return-work-email-again" value={emailAgain} onChange={setEmailAgain} email={email} />
            <Button type="submit" disabled={busy}>
              {busy ? t('organizerReturn.sendCodeBusy') : t('organizerReturn.sendCodeCta')}
            </Button>
          </form>
        ) : (
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              setError('');
              confirmReturnEmail({ challengeId, code: code.trim() })
                .then((r) => {
                  setDone({ eligibleAt: r.eligibleAt, username: r.username });
                  setStep('done');
                })
                .catch((err) => {
                  setError(describe(err));
                  if (err instanceof ApiError && err.code === 'identity_mismatch') {
                    setStatus((s) => (s ? { ...s, attemptsLeft: (err.body as { attemptsLeft?: number } | null)?.attemptsLeft ?? 0 } : s));
                    setStep('choose');
                  }
                })
                .finally(() => setBusy(false));
            }}
          >
            <Field label={t('organizerReturn.codeLabel')} htmlFor="return-code">
              <TextInput
                id="return-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                className="font-mono text-[18px] tracking-[3px] max-w-[14ch]"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={busy}>
              {busy ? t('organizerReturn.confirmCodeBusy') : t('organizerReturn.confirmCodeCta')}
            </Button>
          </form>
        )}
      </div>
    );
  }

  const needsName = status.hasName === undefined ? status.username === null : !status.hasName;
  const typesOwnName = !needsName && status.username === null;
  const workProof = status.workProof;

  // The request sends the chosen proof, the new password's derived values with their own key locked under
  // it, and a new name only as its hash with a copy sealed to their own key.
  async function submit() {
    setError('');
    if (!method) {
      setError(t('organizerReturn.errorPickMethod'));
      return;
    }
    if (needsName && !USERNAME_RULE.test(username.trim())) {
      setError(t('organizerReturn.errorNameInvalid'));
      return;
    }
    if (password.length < 8) {
      setError(t('organizerReturn.errorPasswordShort'));
      return;
    }
    if (password !== passwordAgain) {
      setError(t('organizerReturn.errorPasswordsDiffer'));
      return;
    }
    if (!proof) return;
    setBusy(true);
    try {
      const opened = await openReturn({
        initiativeId,
        organizerKey,
        proof,
        keys: status?.keys,
        method,
        password,
        ...(needsName ? { username: username.trim() } : {}),
        loginName: status?.username ?? (typesOwnName ? username.trim() : null),
      });
      setPassword('');
      setPasswordAgain('');
      setStatus((s) => (s ? { ...s, username: opened.username } : s));
      if (opened.method === 'key') {
        setDone({ eligibleAt: opened.eligibleAt ?? '', username: opened.username });
        setStep('done');
      } else if (opened.method === 'contact') {
        setStep('contactSent');
      } else if (workProof === 'email_code') {
        setReturnRef(opened.returnRef);
        setStep('workEmail');
      } else if (workProof === 'sso_google' || workProof === 'sso_microsoft') {
        window.location.assign(
          buildSsoStartUrl({ provider: workProof === 'sso_google' ? 'google' : 'microsoft', returnRef: opened.returnRef }),
        );
      }
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {header}
      <p className="text-sm mb-2">{t('organizerReturn.explainBody')}</p>
      <p className="text-muted text-xs mb-4">{t('organizerReturn.safeguardNote')}</p>
      {status.lastStopped && (
        <div role="note" className="bg-note-bg border border-gold/40 text-note-fg rounded-md px-4 py-3 mb-4 text-sm">
          {t('organizerReturn.lastStoppedNote')}
        </div>
      )}
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        {needsName ? (
          <>
            <Field label={t('organizerReturn.nameLabel')} htmlFor="return-name">
              <TextInput id="return-name" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
            </Field>
            <p className="text-muted text-xs -mt-2 mb-4">{t('organizerReturn.nameNote')}</p>
          </>
        ) : typesOwnName ? (
          <>
            <Field label={t('organizerReturn.ownNameLabel')} htmlFor="return-name">
              <TextInput id="return-name" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
            </Field>
            <p className="text-muted text-xs -mt-2 mb-4">{t('organizerReturn.ownNameNote')}</p>
          </>
        ) : (
          <p className="text-sm mb-4">{t('organizerReturn.existingName', { name: status.username ?? '' })}</p>
        )}
        <Field label={t('organizerReturn.passwordLabel')} htmlFor="return-password">
          <TextInput
            id="return-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label={t('organizerReturn.passwordAgainLabel')} htmlFor="return-password-again">
          <TextInput
            id="return-password-again"
            type="password"
            autoComplete="new-password"
            value={passwordAgain}
            onChange={(e) => setPasswordAgain(e.target.value)}
          />
        </Field>
        <fieldset className="mb-5">
          <legend className="font-mono text-text text-[11px] font-semibold tracking-[0.5px] uppercase block mb-1.5">
            {t('organizerReturn.methodLabel')}
          </legend>
          <div className="flex flex-col gap-2">
            {workProof && (
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" className="mt-1" name="return-method" checked={method === 'work'} onChange={() => setMethod('work')} />
                <span>
                  {workProof === 'email_code'
                    ? t('organizerReturn.methodWorkEmail', { days: status.waits.verifiedDays })
                    : workProof === 'sso_google'
                      ? t('organizerReturn.methodWorkGoogle', { days: status.waits.verifiedDays })
                      : t('organizerReturn.methodWorkMicrosoft', { days: status.waits.verifiedDays })}
                </span>
              </label>
            )}
            {status.contactProof && (
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" className="mt-1" name="return-method" checked={method === 'contact'} onChange={() => setMethod('contact')} />
                <span>{t('organizerReturn.methodContact', { days: status.waits.verifiedDays })}</span>
              </label>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input type="radio" className="mt-1" name="return-method" checked={method === 'key'} onChange={() => setMethod('key')} />
              <span>{t('organizerReturn.methodKeyOnly', { days: status.waits.keyOnlyDays })}</span>
            </label>
          </div>
        </fieldset>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? t('organizerReturn.submitBusy') : t('organizerReturn.submitCta')}
          </Button>
          <Button variant="ghost" onClick={onBack}>{t('organizerReturn.backCta')}</Button>
        </div>
      </form>
    </div>
  );
}

export function ReturnPendingBody({ eligibleAt, username }: { eligibleAt: string; username: string | null }) {
  const { t } = useTranslation();
  return (
    <>
      <p className="text-sm mb-2">
        {t('organizerReturn.pendingBody', { when: eligibleAt ? formatDateTime(new Date(eligibleAt)) : '' })}
      </p>
      {username && <p className="text-sm mb-2">{t('organizerReturn.pendingUsername', { name: username })}</p>}
      <p className="text-muted text-xs">{t('organizerReturn.pendingNote')}</p>
    </>
  );
}
