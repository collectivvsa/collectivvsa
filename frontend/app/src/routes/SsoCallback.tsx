// Where Google or Microsoft sends the browser back after a work-account sign-in. The code and state go to
// the server from here, and the server's answer decides the next page.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { Button, Card } from '../components/ui';
import { ApiError } from '../api/client';
import { hasCreateInFlight, hasHeldCreateForm } from './createResume';
import { ServerMadeOrganizerSecretError, withBrowserOrganizerKey } from '../auth/organizerCreate';
import { membershipSsoCallback, ssoCallback } from '../api/auth';
import { anonymously } from '../api/quiet';
import { useAuth } from '../auth/AuthContext';
import { endingFrom, formatInviteCode } from '../auth/signInIdentifier';
import { pendingMembershipInitiative, takeReturnedMembershipRequest } from '../features/vouch/verify';

export default function SsoCallback() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { login } = useAuth();
  const started = useRef(false);
  const [membership, setMembership] = useState<{ initiativeId: string; text: string; bad: boolean } | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const params = new URLSearchParams(location.search);
    const providerError = params.get('error');
    const code = params.get('code');
    const state = params.get('state');
    const membershipFor = hasCreateInFlight() ? null : pendingMembershipInitiative();

    if (providerError || !code || !state) {
      if (membershipFor) {
        takeReturnedMembershipRequest();
        navigate(`/participant/${membershipFor}`, { replace: true });
        return;
      }
      navigate(hasCreateInFlight() ? '/create' : '/', {
        state: { ssoError: providerError ?? 'missing_callback_params' },
        replace: true,
      });
      return;
    }

    // Verifying a code-only membership: the exchange is sent without a session, and this tab's other
    // requests wait while it runs and for a random stretch after. The blind signature is finished and kept
    // on this device.
    if (membershipFor) {
      void (async () => {
        const request = takeReturnedMembershipRequest();
        try {
          const result = await anonymously(() => membershipSsoCallback({ code, state }));
          if (!('outcome' in result) || result.outcome !== 'membership_verified' || !request || request.initiativeId !== result.initiativeId) {
            setMembership({ initiativeId: membershipFor, text: t('verifyAndJoin.errorGeneric', { code: 'verification_not_saved' }), bad: true });
            return;
          }
          const kept = await request.finish(result.signature);
          setMembership(
            kept === 'saved'
              ? { initiativeId: result.initiativeId, text: t('membership.verifiedSaved'), bad: false }
              : { initiativeId: result.initiativeId, text: t('verifyAndJoin.errorGeneric', { code: 'verification_not_saved' }), bad: true },
          );
        } catch (err) {
          const errCode = err instanceof ApiError ? err.code : 'unknown_error';
          setMembership({
            initiativeId: membershipFor,
            text: errCode === 'identity_already_used' ? t('membership.verifiedAlreadyUsed') : t('verifyAndJoin.errorGeneric', { code: errCode }),
            bad: true,
          });
        }
      })();
      return;
    }

    // Creating a group sends the organizer credential made in this browser with the code, and an answer
    // carrying a key the server made is refused. Other sign-ins send only the code and state.
    const exchange = hasCreateInFlight()
      ? withBrowserOrganizerKey((organizerCredential) => ssoCallback({ code, state, organizerCredential }))
      : ssoCallback({ code, state }).then((result) => {
          if ('organizerKey' in result) throw new ServerMadeOrganizerSecretError();
          return { result, holdKeys: async () => undefined };
        });
    exchange
      .then(({ result, holdKeys }) => {
        if ('outcome' in result && result.outcome === 'organizer_return') {
          navigate('/organizer/return', {
            state: {
              returnResult: { initiativeId: result.initiativeId, eligibleAt: result.eligibleAt, username: result.username },
            },
            replace: true,
          });
        } else if ('organizerKey' in result) {
          login({ role: 'organizer', initiativeId: result.initiativeId, accessToken: result.accessToken });
          void holdKeys().catch(() => undefined);
          navigate('/create', { state: { createdNotice: result }, replace: true });
        } else if ('outcome' in result && result.outcome === 'membership_verified') {
          setMembership({ initiativeId: result.initiativeId, text: t('verifyAndJoin.errorGeneric', { code: 'verification_not_saved' }), bad: true });
        } else {
          const ending = result.outcome === 'new' ? endingFrom(result.inviteEnding) : null;
          navigate(`/verify/${formatInviteCode(result.initiativeId, ending)}`, { state: { ssoOutcome: result }, replace: true });
        }
      })
      .catch((err) => {
        const code = err instanceof ApiError ? err.code : 'unknown_error';
        const body = err instanceof ApiError ? (err.body as { flow?: string; attemptsLeft?: number; initiativeId?: string } | null) : null;
        if (code === 'invite_code_changed' && body?.initiativeId) {
          navigate(`/verify/${body.initiativeId}`, { replace: true });
          return;
        }
        if (body?.flow === 'organizer_return') {
          navigate('/organizer/return', { state: { returnError: { code, attemptsLeft: body.attemptsLeft } }, replace: true });
          return;
        }
        if (hasCreateInFlight() || (code === 'invalid_or_expired_state' && hasHeldCreateForm())) {
          navigate('/create', { state: { ssoError: code }, replace: true });
          return;
        }
        navigate('/', { state: { ssoError: code }, replace: true });
      });
  }, [location, navigate, login, t]);

  if (membership) {
    return (
      <Card>
        <p role="status" className={`text-[15px] leading-relaxed mb-4 ${membership.bad ? 'text-danger-fg' : ''}`}>
          {membership.text}
        </p>
        <Button onClick={() => navigate(`/participant/${membership.initiativeId}`, { replace: true })}>{t('common.closeAndBack')}</Button>
      </Card>
    );
  }

  return (
    <Card>
      <p className="text-muted text-sm">{t('ssoCallback.processing')}</p>
    </Card>
  );
}
