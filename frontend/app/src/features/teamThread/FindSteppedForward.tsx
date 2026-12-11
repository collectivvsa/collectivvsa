// For the organizers: find by name a member who stepped forward and has a conversation with the organizing
// team to open. The names are the ones the ladder already lists, matched on this device.
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { TextInput } from '../../components/ui';
import { MentionList } from '../feed/useMentionPicker';
import { useLadderLevelMap, type LevelEntry } from '../ladder/ladderLevels';
import { nameBeforeCheck, nameCheck, useOpenedNames } from '../../crypto/openedNames';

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

  const opened = useRef(new Map<string, string>());
  const inUse = open || query !== '';
  const candidates = useMemo(() => {
    if (!inUse) return [];
    const out: Array<{ handle: string; name: string; named: boolean; sealedName: LevelEntry['sealedName'] }> = [];
    for (const [handle, e] of levels) {
      if (!e.teamThread) continue;
      let name = opened.current.get(handle);
      if (name === undefined) {
        const now = nameBeforeCheck(e.sealedName, handle);
        if (now !== null) opened.current.set(handle, (name = now));
      }
      out.push(name !== undefined ? { handle, name, named: true, sealedName: e.sealedName } : { handle, name: handle, named: false, sealedName: null });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [levels, names, inUse]);
  const prefix = query.trim().replace(/^@/, '').toLowerCase();
  const matches = useMemo(() => {
    const starts = (text: string) => text.toLowerCase().startsWith(prefix);
    const shown: Array<{ handle: string; name: string }> = [];
    let checking = 0;
    for (const c of candidates) {
      if (shown.length + checking >= MAX_SUGGESTIONS) break;
      if (!c.named) {
        if (starts(c.name)) shown.push({ handle: c.handle, name: c.name });
        continue;
      }
      if (!starts(c.name) && !starts(c.handle)) continue;
      const check = nameCheck(c.sealedName, c.handle);
      if (check.state === 'verified') {
        if (starts(check.name)) shown.push({ handle: c.handle, name: check.name });
      } else if (check.state === 'pending') {
        checking += 1;
      } else if (starts(c.handle)) {
        shown.push({ handle: c.handle, name: c.handle });
      }
    }
    return shown;
  }, [candidates, prefix, names]);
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
