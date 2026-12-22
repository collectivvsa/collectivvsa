// For the organizers, in groups that join by email code: the list that keeps chosen work addresses from
// being sent a join code. The server keeps each address only as its identity fingerprint, and the list
// shows only labels.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mark } from '../../components/marks';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { Button, Card, Field, TextInput } from '../../components/ui';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { sealText } from '../../crypto/postText';
import { openedFieldText, useOpenedTexts } from '../../crypto/openedTexts';
import { refuseTooLong, SEALING_LOCKED, sealingKeys, TEXT_LIMITS } from '../feed/sealedComposer';
import { shown } from '../feed/sealedPoll';
import { NotSealedLine, plainFieldWhereNoneShould } from '../e2ee/PostSealNote';

import { addBlockedEmail, getEmailBlocklist, removeBlockedEmail } from '../../api/initiatives';

export function EmailBlocklist({ initiativeId, codeIsEnough = false }: { initiativeId: string; codeIsEnough?: boolean }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');

  const query = useQuery({
    queryKey: ['email-blocklist', initiativeId],
    queryFn: () => getEmailBlocklist(authFetch, initiativeId),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['email-blocklist', initiativeId] });
    queryClient.invalidateQueries({ queryKey: ['initiative-data', initiativeId] });
  };

  useOpenedTexts();

  // Adding sends the address as typed, for the server to turn into a fingerprint, and an optional label
  // sealed with the organizers' room key. Without the room key on this device, an add with a label is
  // refused.
  const add = useMutation({
    mutationFn: async () => addBlockedEmail(authFetch, initiativeId, email.trim(), await labelBody(initiativeId, label.trim())),
    onSuccess: () => {
      setEmail('');
      setLabel('');
      setError('');
      invalidate();
    },
    onError: (err) => {
      setError(
        err instanceof ApiError
          ? err.code === SEALING_LOCKED
            ? t(SEALING_LOCKED)
            : t(`emailBlocklist.error.${err.code}`, { defaultValue: describeError(t, err, 'emailBlocklist.errorGeneric') })
          : describeError(t, err, 'emailBlocklist.errorGeneric'),
      );
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => removeBlockedEmail(authFetch, initiativeId, id),
    onSuccess: () => {
      setError('');
      invalidate();
    },
    onError: (err) => {
      setError(
        err instanceof ApiError
          ? t(`emailBlocklist.error.${err.code}`, { defaultValue: describeError(t, err, 'emailBlocklist.errorGeneric') })
          : describeError(t, err, 'emailBlocklist.errorGeneric'),
      );
    },
  });

  const entries = query.data?.entries ?? [];

  function submit() {
    if (email.trim()) add.mutate();
  }

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-4">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('emailBlocklist.heading')}</h3>
          <p className="text-muted text-xs leading-snug">{t('emailBlocklist.body')}</p>
          {codeIsEnough && <p className="text-muted text-xs leading-snug mt-1">{t('emailBlocklist.codeAloneNote')}</p>}
        </div>
        <NoteMark
          name="personHatOff"
          className="shrink-0"
          fill="var(--mark-neutral)"
          secondaryFill="var(--color-gold)"
          tertiaryFill="var(--color-red)"
          shadow="var(--mark-shadow)"
          {...cardMark('personHatOff')}
        />
        <p className="col-span-2 text-text/80 text-xs leading-snug border-l-2 border-teal/50 pl-2">
          {t('emailBlocklist.timing')}
        </p>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end gap-2 mb-2">
        <Field label={t('emailBlocklist.emailLabel')} htmlFor="block-email">
          <TextInput
            id="block-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={t('emailBlocklist.emailPlaceholder')}
          />
        </Field>
        <Field label={t('emailBlocklist.labelLabel')} htmlFor="block-label">
          <TextInput
            id="block-label"
            maxLength={TEXT_LIMITS.blocklistLabel}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('emailBlocklist.labelPlaceholder')}
          />
        </Field>
        <Button onClick={submit} disabled={add.isPending || !email.trim()} className="sm:mb-4">
          {add.isPending ? t('emailBlocklist.addBusy') : t('emailBlocklist.addCta')}
        </Button>
      </div>
      <p className="text-muted text-[11px] mb-3 leading-snug">{t('emailBlocklist.hint')}</p>
      {error && (
        <div role="alert" className="bg-danger-bg border border-red/40 text-danger-fg rounded-md px-4 py-3 mb-3 text-sm">
          {error}
        </div>
      )}

      {query.isError ? (
        <p role="alert" className="text-danger-fg text-[13px]">
          {t('emailBlocklist.loadError')}
        </p>
      ) : entries.length === 0 ? (
        <p className="text-muted text-[13px]">{t('emailBlocklist.empty')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border border border-border rounded-md">
          {entries.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <span className="text-sm truncate block">
                  {e.labelSealed && e.label ? shown(openedFieldText(e.label, 'blocklist-label', 'leads'), t) : e.label || t('emailBlocklist.noLabel')}
                </span>
                {e.label && plainFieldWhereNoneShould(e.label, e.labelSealed === true, e.createdAt) && (
                  <NotSealedLine testId="blocklist-not-sealed" className="text-muted text-[11px]" />
                )}
              </div>
              <button
                type="button"
                onClick={() => remove.mutate(e.id)}
                disabled={remove.isPending}
                aria-label={t('emailBlocklist.remove')}
                className="mark-lift shrink-0 bg-transparent border-none text-muted cursor-pointer hover:text-text"
              >
                <Mark name="close" className="h-4 w-auto shrink-0" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

async function labelBody(initiativeId: string, label: string): Promise<{ labelSealed: string } | undefined> {
  if (!label) return undefined;
  refuseTooLong(label, TEXT_LIMITS.blocklistLabel);
  return { labelSealed: await sealText(sealingKeys(initiativeId, 'leads'), { initiativeId, purpose: 'blocklist-label', channel: 'leads' }, label) };
}
