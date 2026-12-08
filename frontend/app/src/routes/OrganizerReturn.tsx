// Where a former organizer's request to rejoin as a member lands after its proof: a single-use link from
// their personal email, redeemed here, or a work-account sign-in already finished. It says when they can
// sign in as a member.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card } from '../components/ui';
import { ApiError, describeError } from '../api/client';
import { redeemReturnLink, type ReturnProved } from '../api/auth';
import { ReturnPendingBody } from '../features/organizer/OrganizerReturnFlow';

interface ReturnLocationState {
  returnResult?: { initiativeId: string; eligibleAt: string; username: string | null };
  returnError?: { code: string; attemptsLeft?: number };
}

export default function OrganizerReturn() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [handoff] = useState<ReturnLocationState>(() => (location.state as ReturnLocationState | null) ?? {});
  const tokenFromLink = searchParams.get('token');

  const [heldToken] = useState(tokenFromLink ?? '');
  const [result, setResult] = useState<ReturnProved | ReturnLocationState['returnResult'] | null>(
    handoff.returnResult ?? null,
  );
  const [error, setError] = useState('');
  const started = useRef(false);

  function describe(err: { code: string; attemptsLeft?: number } | unknown): string {
    const code = err instanceof ApiError ? err.code : (err as { code?: string })?.code;
    const left = err instanceof ApiError
      ? (err.body as { attemptsLeft?: number } | null)?.attemptsLeft
      : (err as { attemptsLeft?: number })?.attemptsLeft;
    if (code === 'invalid_token' || code === 'invalid_or_expired_return') return t('organizerReturn.errorLinkGone');
    if (code === 'identity_mismatch') return t('organizerReturn.errorIdentityMismatch', { count: left ?? 0 });
    if (code === 'domain_mismatch' || code === 'tenant_mismatch') return t('organizerReturn.errorDomain');
    if (code === 'initiative_frozen') return t('organizerReturn.errorFrozen');
    return err instanceof ApiError ? describeError(t, err, 'organizerReturn.errorGeneric') : t('organizerReturn.errorGeneric', { code });
  }

  // The link's token is removed from the address bar as soon as it is read, and the username a sign-in
  // handed over leaves the history entry.
  useEffect(() => {
    if (!tokenFromLink) return;
    const next = new URLSearchParams(searchParams);
    next.delete('token');
    setSearchParams(next, { replace: true });
  }, []);

  useEffect(() => {
    if (location.state && !tokenFromLink) navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, []);

  useEffect(() => {
    if (started.current || !heldToken) return;
    started.current = true;
    redeemReturnLink({ token: heldToken })
      .then((r) => setResult(r))
      .catch((err) => setError(describe(err)));
  }, [heldToken]);

  const failure = error || (handoff.returnError ? describe(handoff.returnError) : '');

  return (
    <Card>
      <div className="font-display text-xl font-semibold mb-3">{t('organizerReturn.landingHeading')}</div>
      {failure ? (
        <>
          <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-5 text-sm">
            {failure}
          </div>
          <Button variant="ghost" onClick={() => navigate('/organizer/login')}>
            {t('organizerReturn.backToSignInCta')}
          </Button>
        </>
      ) : result ? (
        <>
          <ReturnPendingBody eligibleAt={result.eligibleAt} username={result.username} />
          <div className="mt-5">
            <Button
              onClick={() =>
                navigate('/participant/login', {
                  state: { initiativeId: result.initiativeId, username: result.username ?? undefined },
                })
              }
            >
              {t('organizerReturn.memberSignInCta')}
            </Button>
          </div>
        </>
      ) : heldToken ? (
        <p className="text-muted text-sm">{t('organizerReturn.checkingLink')}</p>
      ) : (
        <>
          <p className="text-sm mb-5">{t('organizerReturn.nothingHere')}</p>
          <Button variant="ghost" onClick={() => navigate('/organizer/login')}>
            {t('organizerReturn.backToSignInCta')}
          </Button>
        </>
      )}
    </Card>
  );
}
