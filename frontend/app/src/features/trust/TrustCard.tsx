// The "Someone you'd go to" card: a member names a coworker they would go to with a problem at work. The
// named member is told how many named them, from two up, never who, and the organizers only how many
// members two or more named. Namings last 30 days, and the namer can see and withdraw their own.
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, TextInput } from '../../components/ui';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { useAuth } from '../../auth/AuthContext';
import { ApiError, describeError } from '../../api/client';
import { getMembersPage } from '../../api/participants';
import { getTrust, nameTrusted, shareTrustCount, withdrawTrusted } from '../../api/noShortcuts';
import { formatDate, formatNumber } from '../../i18n/dates';
import { MentionList } from '../feed/useMentionPicker';
import { shownName, useOpenedNames } from '../../crypto/openedNames';
import { useOpenedTexts } from '../../crypto/openedTexts';

const NAMES_PAGE = 200;
const MAX_SUGGESTIONS = 6;
const NAMEABLE = /^[a-zA-Z0-9_.-]{3,32}$/;

export function TrustCard({ initiativeId, myUsername = null }: { initiativeId: string; myUsername?: string | null }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const inputId = useId();
  const listId = useId();
  const key = ['trust', initiativeId];
  const query = useQuery({ queryKey: key, queryFn: () => getTrust(authFetch, initiativeId) });
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);

  // Suggestions come from the members wall, fetched only once the reader starts typing, and are held in
  // memory.
  const [wanted, setWanted] = useState(false);
  const names = useInfiniteQuery({
    queryKey: ['trust-names', initiativeId],
    queryFn: ({ pageParam }) => getMembersPage(authFetch, initiativeId, pageParam, NAMES_PAGE),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.pagination.hasMore ? last.pagination.cursor : undefined),
    enabled: wanted,
  });
  const opened = useOpenedNames() + useOpenedTexts() * 1e6;
  const alreadyNamed = useMemo(
    () => new Set((query.data?.mine ?? []).map((m) => (shownName(m.sealedName, m.name, m.handle) ?? m.handle).toLowerCase())),
    [query.data, opened],
  );
  const candidates = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const page of names.data?.pages ?? []) {
      for (const m of page.members) {
        const u = shownName(m.name, m.username, m.handle);
        if (!u || !NAMEABLE.test(u)) continue;
        const k = u.toLowerCase();
        if (seen.has(k) || k === myUsername?.toLowerCase() || alreadyNamed.has(k)) continue;
        seen.add(k);
        out.push(u);
      }
    }
    return out;
  }, [names.data, myUsername, alreadyNamed, opened]);
  const prefix = name.trim().replace(/^@/, '').toLowerCase();
  const matches = useMemo(
    () => candidates.filter((c) => c.toLowerCase().startsWith(prefix)).slice(0, MAX_SUGGESTIONS),
    [candidates, prefix],
  );
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = names;
  useEffect(() => {
    if (open && matches.length < MAX_SUGGESTIONS && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [open, matches.length, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const listOpen = open && matches.length > 0;

  function choose(picked: string) {
    setName(picked);
    setError('');
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (listOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlight((h) => (h + 1) % matches.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlight((h) => (h - 1 + matches.length) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        choose(matches[highlight] ?? matches[0]!);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        return;
      }
    }
    if (e.key === 'Enter') submit();
  }
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  // Naming sends a hash of the typed name, and the name itself only when it has the form of a public
  // handle.
  const add = useMutation({
    mutationFn: (typed: string) => nameTrusted(authFetch, initiativeId, typed),
    onSuccess: () => {
      setName('');
      void refresh();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'trust_member_not_found') setError(t('trust.errorNotFound'));
      else if (err instanceof ApiError && err.code === 'trust_self') setError(t('trust.errorSelf'));
      else if (err instanceof ApiError && err.code === 'trust_limit') setError(t('trust.errorLimit'));
      else setError(describeError(t, err, 'organizerFeed.errorGeneric'));
    },
  });
  const remove = useMutation({ mutationFn: (handle: string) => withdrawTrusted(authFetch, initiativeId, handle), onSuccess: () => void refresh() });

  const view = query.data;

  function submit() {
    const typed = name.trim().replace(/^@/, '');
    if (!typed) return;
    setError('');
    setOpen(false);
    add.mutate(typed);
  }

  return (
    <Card>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 mb-3">
        <div>
          <h3 className="font-display text-base font-semibold mb-1">{t('trust.heading')}</h3>
          <p className="text-muted text-xs leading-snug">{t('trust.intro')}</p>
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

      {view?.namedCount != null && (
        <p className="rounded-md bg-note-bg text-note-fg px-3 py-2 text-sm mb-3" data-testid="trust-named">
          {t('trust.named', { number: formatNumber(view.namedCount) })}
        </p>
      )}
      {view?.namedCount != null && <ShareWithTeam initiativeId={initiativeId} />}
      {view?.teamNamed && (
        <p className="rounded-md bg-note-bg text-note-fg px-3 py-2 text-sm mb-3" data-testid="trust-team-named">
          {view.teamNamed.count == null
            ? t('trust.teamNamedFew')
            : t('trust.teamNamed', { number: formatNumber(view.teamNamed.count) })}
        </p>
      )}

      <label htmlFor={inputId} className="text-muted text-[11px] block mb-0.5">
        {t('trust.pickLabel')}
      </label>
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <div className="relative min-w-0 flex-1 max-w-[16rem]">
          <TextInput
            id={inputId}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={listOpen}
            aria-controls={listId}
            autoComplete="off"
            value={name}
            onFocus={() => {
              setWanted(true);
              setOpen(true);
            }}
            onBlur={() => setOpen(false)}
            onChange={(e) => {
              setName(e.target.value);
              setError('');
              setWanted(true);
              setOpen(true);
              setHighlight(0);
            }}
            onKeyDown={onKeyDown}
          />
          {listOpen && (
            <MentionList
              id={listId}
              matches={matches}
              highlight={highlight}
              onChoose={choose}
              placement="below"
              label={t('trust.pickLabel')}
              hint={null}
            />
          )}
        </div>
        <Button onClick={submit} disabled={add.isPending || !name.trim()}>
          {t('trust.nameCta')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-danger-fg text-xs mt-1">
          {error}
        </p>
      )}
      <p className="text-muted text-[11px] mt-1">{t('trust.expiry')}</p>

      {view && view.mine.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <div className="font-display text-[14px] font-semibold mb-1">{t('trust.yours')}</div>
          <ul className="flex flex-col gap-1 text-[13px]" data-testid="trust-mine">
            {view.mine.map((m) => (
              <li key={m.handle} className="flex flex-wrap items-baseline gap-x-3">
                <span className="font-semibold">{shownName(m.sealedName, m.name, m.handle) ?? m.handle}</span>
                <span className="text-muted text-[11px]">{formatDate(new Date(m.createdAt))}</span>
                <button
                  type="button"
                  className="bg-transparent border-none p-0 text-teal text-xs underline cursor-pointer"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(m.handle)}
                >
                  {t('trust.withdrawCta')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

// The named member may choose to post their number into their own conversation with the organizing team.
// The server writes the number.
function ShareWithTeam({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const share = useMutation({
    mutationFn: () => shareTrustCount(authFetch, initiativeId),
    onSuccess: () => {
      setError('');
      void queryClient.invalidateQueries({ queryKey: ['team-thread', initiativeId] });
      void queryClient.invalidateQueries({ queryKey: ['read-markers', initiativeId] });
    },
    onError: (err) =>
      setError(err instanceof ApiError && err.code === 'trust_below_floor' ? t('trust.errorShareFloor') : describeError(t, err, 'organizerFeed.errorGeneric')),
  });
  return (
    <div className="mb-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button variant="secondary" onClick={() => share.mutate()} disabled={share.isPending}>
          {t('trust.shareCta')}
        </Button>
        {share.isSuccess && (
          <span role="status" className="text-muted text-[13px]">
            {t('trust.shared')}
          </span>
        )}
      </div>
      <p className="text-muted text-[11px] mt-1">{t('trust.shareHint')}</p>
      {error && (
        <p role="alert" className="text-danger-fg text-xs mt-1">
          {error}
        </p>
      )}
    </div>
  );
}
