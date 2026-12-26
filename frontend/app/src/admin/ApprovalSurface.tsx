// The approval screen for an approver account: enter a reference, read what the request asks for, and
// approve it under the signed-in account. It shows the group's ID, not its name, which the approver's
// database role cannot read.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button, Card, Field, TextInput, Tabs } from '../components/ui';
import { useAdminAuth } from './AdminAuthContext';
import { OperatorSettings } from './OperatorSettings';
import { revealIfOffScreen } from './revealOnScreen';
import { ApiError, describeError } from '../api/client';
import {
  approveApprovalRequest,
  fetchApproverIdentity,
  lookupApprovalRequest,
  type ApprovalRequestView,
} from '../api/admin';
import { formatDateTime } from '../i18n/dates';

type ApproverTab = 'approve' | 'settings';

function ApproverTabs({ tab, onChange }: { tab: ApproverTab; onChange: (t: ApproverTab) => void }) {
  const { t } = useTranslation();
  return (
    <Tabs
      tab={tab}
      onChange={onChange}
      aria-label={t('approvals.tabsLabel')}
      tabs={[
        ['approve', t('approvals.tabApprove')],
        ['settings', t('approvals.tabSettings')],
      ]}
    />
  );
}

export function ApprovalSurface() {
  const { t } = useTranslation();
  const { adminFetch, logout } = useAdminAuth();
  const [reference, setReference] = useState('');
  const [tab, setTab] = useState<ApproverTab>('approve');
  const [found, setFound] = useState<ApprovalRequestView | null>(null);
  const [error, setError] = useState('');
  const [approveError, setApproveError] = useState('');
  const summaryRef = useRef<HTMLDivElement>(null);

  const identity = useQuery({
    queryKey: ['admin', 'approver-identity'],
    queryFn: () => fetchApproverIdentity(adminFetch),
  });

  // Looking up sends the reference in the request body. An unknown, expired or cancelled reference gets
  // the same message.
  const lookup = useMutation({
    mutationFn: (ref: string) => lookupApprovalRequest(adminFetch, ref),
    onSuccess: (view) => {
      setFound(view);
      setError('');
      setApproveError('');
      approve.reset();
      revealIfOffScreen(summaryRef);
    },
    onError: (err) => {
      setFound(null);
      setError(
        err instanceof ApiError && err.code === 'request_not_found'
          ? t('approvals.notFound')
          : describeError(t, err, 'approvals.errorGeneric'),
      );
    },
  });

  // Approving sends only the reference. The server records the approval for the signed-in account and
  // refuses one that is not an active approver.
  const approve = useMutation({
    mutationFn: (ref: string) => approveApprovalRequest(adminFetch, ref),
    onSuccess: (res) => {
      setApproveError('');
      setFound((prev) => (prev ? { ...prev, approvalsSoFar: res.approvalsSoFar } : prev));
    },
    onError: (err) => {
      setApproveError(
        err instanceof ApiError && err.code === 'not_an_active_approver'
          ? t('approvals.notAnApprover')
          : describeError(t, err, 'approvals.errorGeneric'),
      );
    },
  });

  if (identity.isPending) return <p className="text-muted text-sm">{t('approvals.loading')}</p>;

  if (identity.data && identity.data.approverLabel === null) {
    return (
      <Card>
        <div className="font-display text-lg font-semibold mb-2">{t('approvals.heading')}</div>
        <p className="text-sm mb-4">{t('approvals.notAnApprover')}</p>
        <Button variant="secondary" onClick={() => void logout()}>{t('approvals.signOut')}</Button>
      </Card>
    );
  }

  if (tab === 'settings') {
    return (
      <div className="flex flex-col gap-4">
        <ApproverTabs tab={tab} onChange={setTab} />
        <OperatorSettings account="approver" />
        <div>
          <Button variant="secondary" onClick={() => void logout()}>{t('approvals.signOut')}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ApproverTabs tab={tab} onChange={setTab} />
      <Card>
        <div className="font-display text-lg font-semibold mb-1">{t('approvals.heading')}</div>
        <p className="text-muted text-sm mb-4">
          {t('approvals.signedInAs', { label: identity.data?.approverLabel ?? '' })}
        </p>
        <p className="text-sm mb-4">{t('approvals.intro')}</p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const ref = reference.trim().toLowerCase();
            if (ref) lookup.mutate(ref);
          }}
          className="flex flex-col gap-3"
        >
          <Field htmlFor="approval-reference" label={t('approvals.referenceLabel')}>
            <TextInput
              id="approval-reference"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <span className="text-muted text-xs block mt-1">{t('approvals.referenceHint')}</span>
          </Field>
          <div>
            <Button type="submit" disabled={lookup.isPending || reference.trim().length === 0}>
              {lookup.isPending ? t('approvals.lookingUp') : t('approvals.lookUpCta')}
            </Button>
          </div>
        </form>

        {error && (
          <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mt-4 text-sm">
            {error}
          </div>
        )}
      </Card>

      {found && (
        <div ref={summaryRef} className="scroll-mt-4">
        <Card>
          <div className="font-display text-base font-semibold mb-3">{t('approvals.summaryHeading')}</div>
          <dl className="text-sm flex flex-col gap-2 mb-4">
            <div>
              <dt className="text-muted">{t('approvals.fieldAction')}</dt>
              <dd className="font-semibold">{t(`approvals.action.${found.action}`, { defaultValue: found.action })}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('approvals.fieldCase')}</dt>
              <dd className="font-semibold">{found.caseRef}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('approvals.fieldTarget')}</dt>
              <dd className="font-mono">{found.target}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('approvals.fieldRequestedBy')}</dt>
              <dd>{found.requestedBy ?? t('approvals.requestedByUnknown')}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('approvals.fieldFiled')}</dt>
              <dd>{formatDateTime(found.createdAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('approvals.fieldExpires')}</dt>
              <dd>{formatDateTime(found.expiresAt)}</dd>
            </div>
            <div>
              <dt className="text-muted">{t('approvals.fieldProgress')}</dt>
              <dd className="font-semibold">
                {t('approvals.progress', { have: found.approvalsSoFar, need: found.approvalsRequired })}
              </dd>
            </div>
          </dl>

          <p className="text-muted text-xs mb-4">{t('approvals.noNameNote')}</p>

          {approve.isSuccess ? (
            <div role="status" className="bg-success-bg border border-green/40 text-success-fg rounded-md px-4 py-3 text-sm">
              {t('approvals.recorded', {
                have: found.approvalsSoFar,
                need: found.approvalsRequired,
              })}
            </div>
          ) : (
            <>
              <p className="text-sm mb-3">{t('approvals.confirmBody')}</p>
              {approveError && (
                <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
                  {approveError}
                </div>
              )}
              <Button
                onClick={() => approve.mutate(found.reference)}
                disabled={approve.isPending}
              >
                {approve.isPending ? t('approvals.approvingCta') : t('approvals.approveCta')}
              </Button>
            </>
          )}
        </Card>
        </div>
      )}

      <div>
        <Button variant="secondary" onClick={() => void logout()}>{t('approvals.signOut')}</Button>
      </div>
    </div>
  );
}
