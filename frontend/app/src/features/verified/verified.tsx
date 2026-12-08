// Identity verified in person: the green check on a member, and the organizers' control to mark or remove
// it. The server sends the list of verified members only to the organizers and to verified members.
import { useVerifiedEvent } from './eventChannel';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { getVerified, setVerified } from '../../api/noShortcuts';
import { NoteMark } from '../../components/noteMarks';
import { Button } from '../../components/ui';
import { Tip } from '../../components/ui/Tip';
import { VerifiedKeyHandOver } from '../e2ee/VerifiedKeyPanel';

interface VerifiedValue {
  handles: ReadonlySet<string>;
  mine: boolean;
}
const EMPTY: VerifiedValue = { handles: new Set(), mine: false };
const VerifiedContext = createContext<VerifiedValue>(EMPTY);

// One read of the list per dashboard, plus the reader's own mark when they are verified.
export function VerifiedProvider({ initiativeId, me, children }: { initiativeId: string; me?: string | null; children: ReactNode }) {
  const { authFetch } = useAuth();
  const query = useQuery({ queryKey: ['verified', initiativeId], queryFn: () => getVerified(authFetch, initiativeId) });
  const members = query.data?.members;
  const mine = query.data?.mine ?? false;
  const value = useMemo(() => {
    const handles = new Set(members ?? []);
    if (mine && me) handles.add(me);
    return { handles, mine };
  }, [members, mine, me]);
  return <VerifiedContext.Provider value={value}>{children}</VerifiedContext.Provider>;
}

export function useVerifiedHandles(): ReadonlySet<string> {
  return useContext(VerifiedContext).handles;
}

export function useIsVerified(handle: string | null | undefined): boolean {
  const { handles } = useContext(VerifiedContext);
  return handle ? handles.has(handle) : false;
}

// The Verified chat's readers: the organizers, and members verified in person.
export function useReadsVerifiedChat(initiativeId: string, isLead: boolean): boolean {
  const { authFetch } = useAuth();
  const query = useQuery({ queryKey: ['verified', initiativeId], queryFn: () => getVerified(authFetch, initiativeId) });
  return isLead || query.data?.mine === true;
}

export function WithVerified({ handle, children }: { handle: string | null | undefined; children: (verified: boolean) => ReactNode }) {
  return <>{children(useIsVerified(handle))}</>;
}

export function VerifiedMark({ size }: { size: number }) {
  return <NoteMark name="check" fill="var(--color-green)" shadow="var(--mark-shadow)" size={size} />;
}

export function VerifiedCheck({ size, label }: { size: number; label?: string | null }) {
  const { t } = useTranslation();
  const name = label === undefined ? t('verified.label') : label;
  if (name === null) {
    return (
      <span aria-hidden="true" className="inline-flex leading-none" data-verified>
        <VerifiedMark size={size} />
      </span>
    );
  }
  return (
    <span role="img" aria-label={name} title={name} className="inline-flex leading-none" data-verified>
      <VerifiedMark size={size} />
    </span>
  );
}

export function VerifiedOnlyTip({
  line,
  triggerClassName,
  wrapClassName,
  children,
}: {
  line: string;
  triggerClassName: string;
  wrapClassName?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const label = t('verifiedEvents.onlyLabel');
  return (
    <Tip
      trigger={children}
      triggerLabel={label}
      heading={label}
      lines={[line]}
      triggerClassName={`mark-lift relative cursor-help border-0 bg-transparent p-0 before:absolute before:-inset-1.5 ${triggerClassName}`}
      wrapClassName={wrapClassName}
    />
  );
}

export function VerifiedEventCorner({ size = 44, top = 0 }: { size?: number; top?: number }) {
  const { t } = useTranslation();
  const verified = useVerifiedEvent();
  if (!verified) return null;
  return (
    <span
      className="absolute z-[1] grid place-items-center leading-none"
      style={{ top: top - size * 0.2, left: -size * 0.2 }}
      data-testid="verified-event-corner"
    >
      <VerifiedCheck size={size} label={t('verifiedEvents.onlyLabel')} />
    </span>
  );
}

export function VerifiedCheckGlyph({ size }: { size: number }) {
  const { t } = useTranslation();
  return (
    <>
      <title>{t('verified.label')}</title>
      <NoteMark name="check" fill="var(--color-green)" shadow="var(--mark-shadow)" size={size} />
    </>
  );
}

export function VerifiedLegend() {
  const { t } = useTranslation();
  const { handles, mine } = useContext(VerifiedContext);
  if (handles.size === 0 && !mine) return null;
  return (
    <p className="-mt-2 mb-4 flex items-center gap-2 text-[13px]" data-testid="verified-legend">
      <span aria-hidden="true" className="inline-flex shrink-0 leading-none">
        <NoteMark name="check" fill="var(--color-green)" shadow="var(--mark-shadow)" size={22} />
      </span>
      <span>{t('verified.legend')}</span>
    </p>
  );
}

// Marking needs a held meeting with the member, which the server checks. Removing needs none. A marked
// member's Verified chat key can be handed over from here.
export function VerifyControl({ initiativeId, handle, removeOnly = false }: { initiativeId: string; handle: string; removeOnly?: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const verified = useIsVerified(handle);
  const [error, setError] = useState('');
  const change = useMutation({
    mutationFn: (next: boolean) => setVerified(authFetch, initiativeId, handle, next),
    onSuccess: () => {
      setError('');
      void queryClient.invalidateQueries({ queryKey: ['verified', initiativeId] });
    },
    onError: (err) =>
      setError(err instanceof ApiError && err.code === 'verification_needs_held_meeting' ? t('verified.errorNeedsMeeting') : describeError(t, err, 'organizerFeed.errorGeneric')),
  });
  if (removeOnly && !verified) return null;
  return (
    <div className="mt-1" data-testid="verify-control">
      {verified ? (
        <p className="text-sm flex flex-wrap items-center gap-x-3">
          <VerifiedCheck size={20} />
          <span className="font-semibold">{t('verified.marked')}</span>
          <button
            type="button"
            className="bg-transparent border-none p-0 text-teal text-xs underline cursor-pointer"
            disabled={change.isPending}
            onClick={() => change.mutate(false)}
          >
            {t('verified.removeCta')}
          </button>
        </p>
      ) : null}
      {verified && !removeOnly && <VerifiedKeyHandOver initiativeId={initiativeId} handle={handle} />}
      {verified ? null : (
        <div>
          <Button variant="secondary" disabled={change.isPending} onClick={() => change.mutate(true)}>
            {t('verified.markCta')}
          </Button>
          <p className="text-muted text-[11px] mt-1">{t('verified.markHint')}</p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger-fg text-xs mt-1">
          {error}
        </p>
      )}
    </div>
  );
}
