// For the organizers: find by name a member who stepped forward and has a conversation with the organizing
// team to open. The names are the ones the ladder already lists, matched on this device.
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput } from '../../components/ui';
import { MentionList } from '../feed/useMentionPicker';
import { useLadderLevelMap } from '../ladder/ladderLevels';
import { useOpenedNames } from '../../crypto/openedNames';

const MAX_SUGGESTIONS = 8;

export function FindSteppedForward({ onChoose }: { onChoose: (member: { handle: string; name: string }) => void }) {
  const { t } = useTranslation();
  const inputId = useId();
  const listId = useId();
  const levels = useLadderLevelMap();
  const names = useOpenedNames();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);

  const candidates = useMemo(
    () =>
      [...levels.entries()]
        .filter(([, e]) => e.teamThread && e.name)
        .map(([handle, e]) => ({ handle, name: e.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [levels, names],
  );
  const prefix = query.trim().replace(/^@/, '').toLowerCase();
  const matches = useMemo(() => candidates.filter((c) => c.name.toLowerCase().startsWith(prefix)).slice(0, MAX_SUGGESTIONS), [candidates, prefix]);
  const listOpen = open && matches.length > 0;

  function choose(name: string) {
    const member = matches.find((c) => c.name === name);
    if (!member) return;
    setQuery('');
    setOpen(false);
    onChoose(member);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!listOpen) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => (h + 1) % matches.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => (h - 1 + matches.length) % matches.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      choose((matches[highlight] ?? matches[0]!).name);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    }
  }

  return (
    <div className="mb-3">
      <label htmlFor={inputId} className="text-muted text-[11px] block mb-0.5">
        {t('teamThread.findLabel')}
      </label>
      <div className="relative max-w-[16rem]">
        <TextInput
          id={inputId}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listId}
          autoComplete="off"
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setHighlight(0);
          }}
          onKeyDown={onKeyDown}
        />
        {listOpen && (
          <MentionList
            id={listId}
            matches={matches.map((m) => m.name)}
            highlight={highlight}
            onChoose={choose}
            placement="below"
            label={t('teamThread.findLabel')}
            hint={null}
          />
        )}
      </div>
      {open && prefix && matches.length === 0 && (
        <p role="status" className="text-muted text-xs mt-1">
          {t('teamThread.findNone')}
        </p>
      )}
    </div>
  );
}
