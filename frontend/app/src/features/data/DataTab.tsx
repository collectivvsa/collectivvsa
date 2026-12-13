// The Data tab: what the app stores about the group, redacted by the server for this viewer, with whether
// each value is stored, readable by anyone, and visible to you. A sealed value the viewer may read opens
// on this device.
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { renderCopy, type Copy } from '../../i18n/copy';
import { useQuery } from '@tanstack/react-query';
import { Mark } from '../../components/marks';
import { NoteMark } from '../../components/noteMarks';
import { cardMark } from '../../components/cardMark';
import { Card, TabPanel, Tip, withGlossary } from '../../components/ui';
import { Dialog } from '../../components/ui/Dialog';
import { FolderDrawer, dataSectionTabKey, useFolderColor } from './FolderDrawer';
import { useShelfGrid, type ShelfGrid } from './shelfGrid';
import { OpenFolder } from './OpenFolder';
import { KeyGlyph } from './KeyGlyph';
import { useTheme } from '../../theme/theme';
import { useAuth } from '../../auth/AuthContext';
import { describeError } from '../../api/client';
import { getDataKeyView, getInitiativeData, getInitiativeDataCategory } from '../../api/initiatives';
import { ApiError } from '../../api/client';
import { useWindowedPages } from '../../api/windowedPages';
import type { DataSearchMatch, WalkedPage } from '../../api/search';
import { searchDataSectionHere } from './searchOnDevice';
import { landOnElement } from '../../lib/landOnElement';
import { SearchPanel, type PanelMatch } from '../search/SearchPanel';
import type { DataCategory, DataField, DataInventory, DataKeyNum, DataKeyViewRow, DataRecord, SealedOpening } from '../../api/types';
import { DataTabInitiative, RecordAction } from './RecordAction';
import { openedField, useOpenedFields } from './openedFields';
import { ensureTeamKeys } from '../documents/sealedDocuments';
import { subscribeGroupKeys } from '../../crypto/groupKeyStore';
import { subscribeRoomKeys } from '../../crypto/roomKeyStore';

const LEGEND_COLLAPSE_AFTER_MS = 3000;

export function DataTab({ initiativeId }: { initiativeId: string }) {
  const { t } = useTranslation();
  const folderColor = useFolderColor();
  const { authFetch, session } = useAuth();
  // Reads the team keys, and for the organizers their own copies of the room keys, so suggestions on
  // sealed documents can open on this device.
  useEffect(() => {
    const read = () => void ensureTeamKeys(authFetch, initiativeId, { roomKeys: true });
    read();
    const offGroup = subscribeGroupKeys(read);
    const offRoom = subscribeRoomKeys(read);
    return () => {
      offGroup();
      offRoom();
    };
  }, [authFetch, initiativeId]);
  const query = useQuery({
    queryKey: ['initiative-data', initiativeId],
    queryFn: () => getInitiativeData(authFetch, initiativeId),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const [section, setSection] = useState('');
  const shelf = useShelfGrid();
  const [keyPickerOpen, setKeyPickerOpen] = useState(false);
  const [keyFilter, setKeyFilter] = useState<DataKeyNum | null>(null);
  const categories = query.data?.categories ?? [];
  const activeKey = categories.some((c) => c.key === section) ? section : (categories[0]?.key ?? '');
  const active = categories.find((c) => c.key === activeKey);
  const activeIndex = categories.findIndex((c) => c.key === activeKey);
  const hasLeaveMarks = categories.some(
    (c) => c.records.some((r) => r.deletedOnLeave || r.fields.some((f) => f.deletedOnLeave)),
  );

  const [legendOpen, setLegendOpen] = useState(false);
  const legendRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!legendOpen) return;
    const el = legendRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) {
          timer = setTimeout(() => setLegendOpen(false), LEGEND_COLLAPSE_AFTER_MS);
        } else if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
      },
      { threshold: 0 },
    );
    io.observe(el);
    return () => {
      if (timer) clearTimeout(timer);
      io.disconnect();
    };
  }, [legendOpen]);

  return (
    <DataTabInitiative.Provider value={initiativeId}>
    <div className="flex flex-col gap-4">
      <div ref={legendRef}>
        <Card>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold mb-2">{t('data.heading')}</h2>
              <p className="text-[15px] leading-relaxed">{t('data.intro')}</p>
            </div>
            <NoteMark
              name="lock"
              className="shrink-0"
              fill="var(--mark-neutral)"
              shadow="var(--mark-shadow)"
              {...cardMark('lock')}
            />
          </div>

          <button
            type="button"
            onClick={() => setLegendOpen((v) => !v)}
            aria-expanded={legendOpen}
            className="mark-lift mt-2 inline-flex items-center gap-1 border-0 bg-transparent p-0 cursor-pointer text-muted text-xs hover:text-text"
          >
            {legendOpen ? t('data.legendLess') : t('data.legendMore')}
            <Mark
              name={legendOpen ? 'chevronUp' : 'chevronDown'}
              className="h-3.5 w-auto shrink-0"
              fill="var(--mark-quiet)"
            />
          </button>

          {legendOpen && (
            <div className="mt-2">
              <p className="text-muted text-[13px] leading-relaxed">
                {withGlossary(
                  t(
                    session?.role === 'organizer' ? 'data.deletionNoteOrganizer' : 'data.deletionNote',
                  ),
                )}
              </p>
              {hasLeaveMarks && (
                <p className="text-danger-fg text-[13px] leading-relaxed mt-2 flex items-start gap-2">
                  <LeaveBadge />
                  <span>{t('data.erasedIfYouLeaveNote')}</span>
                </p>
              )}
              {query.data && (
                <>
                  <p className="text-muted text-xs mt-3 leading-relaxed">{renderCopy(t, query.data.legend)}</p>
                  <ColumnKey />
                  <EncKeyLegend />
                  <UnlockedLegend />
                </>
              )}
            </div>
          )}
        </Card>
      </div>

      {query.isLoading && <Card>{t('data.loading')}</Card>}
      {query.isError && (
        <Card>
          <p role="alert" className="text-danger-fg text-sm">
            {t('data.error', { code: query.error instanceof ApiError ? query.error.code : 'unknown' })}
          </p>
        </Card>
      )}

      {categories.length > 0 && query.data && (
        <div>
          <FolderDrawer
            shelf={shelf}
            aria-label={t('data.sectionsLabel')}
            tab={activeKey}
            onChange={(key) => {
              setSection(key);
              setKeyFilter(null);
            }}
            tabs={categories.map((c): [string, string] => [c.key, renderCopy(t, c.title)])}
            onKeyholeClick={() => setKeyPickerOpen(true)}
            keyholeLabel={t('data.keyView.openLabel')}
            keyholeActive={keyFilter !== null}
          />
          {keyFilter !== null ? (
            <KeyView
              keyNum={keyFilter}
              initiativeId={initiativeId}
              categoryOrder={categories.map((c) => c.key)}
              columns={query.data.columns}
              onClose={() => setKeyFilter(null)}
              shelf={shelf}
            />
          ) : (
            active && (
              <TabPanel tabKey={dataSectionTabKey(active.key)}>
                <OpenFolder color={folderColor(activeIndex, categories.length, shelf)} title={renderCopy(t, active.title)}>
                  {active.pagination ? (
                    <PaginatedCategoryCard
                      key={active.key}
                      category={active}
                      columns={query.data.columns}
                      initiativeId={initiativeId}
                    />
                  ) : (
                    <CategoryCard category={active} columns={query.data.columns} />
                  )}
                </OpenFolder>
              </TabPanel>
            )
          )}
        </div>
      )}

      <KeyPickerDialog
        open={keyPickerOpen}
        onClose={() => setKeyPickerOpen(false)}
        onPick={(keyNum) => {
          setKeyFilter(keyNum);
          setKeyPickerOpen(false);
        }}
      />
    </div>
    </DataTabInitiative.Provider>
  );
}

type Columns = DataInventory['columns'];

function ColumnKey() {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-4 mt-3 text-[11px] text-muted">
      <span className="inline-flex items-center gap-1">
        <YesNo on /> {t('data.yes')}
      </span>
      <span className="inline-flex items-center gap-1">
        <YesNo on={false} emphasize /> {t('data.no')}
      </span>
    </div>
  );
}

function YesNo({ on, emphasize = false }: { on: boolean; emphasize?: boolean }) {
  return on ? (
    <NoteMark name="check" className="text-border shrink-0" fill="var(--color-green)" size={16} />
  ) : (
    <NoteMark
      name="close"
      className="text-border shrink-0"
      fill={emphasize ? 'var(--color-red)' : 'var(--mark-quiet)'}
      size={21}
    />
  );
}

const COLLAPSIBLE_CATEGORIES = new Set(['participants', 'posts', 'documents']);
const COLLAPSIBLE_WHEN_PAGED = new Set(['room', 'verified']);
const isCollapsible = (category: DataCategory): boolean =>
  COLLAPSIBLE_CATEGORIES.has(category.key) || (COLLAPSIBLE_WHEN_PAGED.has(category.key) && category.pagination !== undefined);

const MESSAGE_SECTIONS = new Set(['team_thread', 'support']);
const MESSAGE_TITLE_KEY = 'data.inv.titles.message';
const isMessageTitle = (title: DataCategory['records'][number]['title']): boolean =>
  typeof title === 'object' && title !== null && !Array.isArray(title) && title.key === MESSAGE_TITLE_KEY;

function CategoryCard({
  category,
  columns,
  highlight,
}: {
  category: DataCategory;
  columns: Columns;
  highlight?: number | null;
}) {
  const { t } = useTranslation();
  const wholeSection = isCollapsible(category);
  const messages = MESSAGE_SECTIONS.has(category.key);
  const collapsibleRecord = (record: DataCategory['records'][number]): boolean => wholeSection || (messages && isMessageTitle(record.title));
  const [expanded, setExpanded] = useState<Set<number>>(() =>
    category.key === 'participants' ? new Set([0]) : new Set(),
  );
  useEffect(() => {
    if (highlight == null) return;
    setExpanded((prev) => new Set(prev).add(highlight));
    const el = document.getElementById(`data-record-${category.key}-${highlight}`);
    if (el) landOnElement(el, undefined, 'smooth');
  }, [category.key, category.records, highlight]);

  return (
    <div>
      <p className="text-muted text-xs mb-4 leading-relaxed">{renderCopy(t, category.description)}</p>
      {category.records.length === 0 ? (
        <p className="text-muted text-[13px]">—</p>
      ) : (
        <div className="flex flex-col gap-3">
          {category.records.map((record, i) => {
            const collapsible = collapsibleRecord(record);
            const open = !collapsible || !record.title || expanded.has(i);
            return (
              <div
                key={i}
                id={`data-record-${category.key}-${i}`}
                className={`rounded-md p-3 border ${
                  highlight === i
                    ? 'border-gold ring-1 ring-gold/40'
                    : record.deletedOnLeave
                      ? 'border-red/50 bg-red/5'
                      : 'border-border'
                }`}
              >
                {(record.title || record.deletedOnLeave) && (
                  <div className="flex items-center justify-between gap-2 mb-2">
                    {record.title ? (
                      collapsible ? (
                        <button
                          type="button"
                          aria-expanded={open}
                          onClick={() =>
                            setExpanded((prev) => {
                              const next = new Set(prev);
                              if (next.has(i)) next.delete(i);
                              else next.add(i);
                              return next;
                            })
                          }
                          className="mark-lift min-w-0 flex-1 flex items-center gap-1.5 text-left cursor-pointer"
                        >
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center">
                            <Mark
                              name={open ? 'chevronDown' : 'chevronRight'}
                              className={open ? 'h-3.5 w-auto' : 'h-5 w-auto'}
                              fill="var(--mark-quiet)"
                            />
                          </span>
                          <span className="font-mono text-[13px] font-semibold break-words">{renderCopy(t, record.title)}</span>
                          {!open && (
                            <span className="shrink-0 text-muted text-[11px] font-body">
                              {t('data.fieldCount', { count: record.fields.length })}
                            </span>
                          )}
                        </button>
                      ) : (
                        <div className="font-mono text-[13px] font-semibold break-words">{renderCopy(t, record.title)}</div>
                      )
                    ) : (
                      <span />
                    )}
                    {record.deletedOnLeave && <LeaveBadge />}
                  </div>
                )}
                {open && (
                  <div className="flex flex-col divide-y divide-border">
                    {record.fields.map((field, j) => (
                      <FieldRow key={j} field={field} columns={columns} />
                    ))}
                  </div>
                )}
                {open && record.action && <RecordAction action={record.action} />}
              </div>
            );
          })}
        </div>
      )}
      {category.note && <p className="text-muted text-xs mt-3">{renderCopy(t, category.note)}</p>}
    </div>
  );
}

function PageButton({
  label,
  busyLabel,
  busy,
  disabled,
  onClick,
}: {
  label: string;
  busyLabel: string;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="font-body text-sm px-4 py-2 rounded-md border border-border text-muted hover:text-text cursor-pointer disabled:opacity-50"
    >
      {busy ? busyLabel : label}
    </button>
  );
}

// A long section is paged from the server. Its search walks the pages on this device and never sends the
// query.
function PaginatedCategoryCard({
  category,
  columns,
  initiativeId,
}: {
  category: DataCategory;
  columns: Columns;
  initiativeId: string;
}) {
  const { t } = useTranslation();
  const { authFetch } = useAuth();
  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const page = await getInitiativeDataCategory(authFetch, initiativeId, category.key, cursor);
      return { rows: page.records, cursor: page.pagination.cursor, hasMore: page.pagination.hasMore };
    },
    [authFetch, category.key, initiativeId],
  );
  const first = useMemo(
    () => ({
      rows: category.records,
      cursor: category.pagination?.cursor ?? null,
      hasMore: category.pagination?.hasMore ?? false,
    }),
    [category.pagination?.cursor, category.pagination?.hasMore, category.records],
  );
  const w = useWindowedPages<DataRecord>(first, fetchPage);
  const error = w.error
    ? t('data.error', { code: w.error instanceof ApiError ? w.error.code : 'unknown' })
    : '';

  const [highlight, setHighlight] = useState<number | null>(null);
  const pageAway = (move: () => void) => () => {
    setHighlight(null);
    move();
  };
  const walk = useRef<{ token: number; pages: WalkedPage[] }>({ token: 0, pages: [] });
  const searchSection = useCallback(
    async (query: string, resume: string | null) => {
      const fresh = resume === null;
      const token = fresh ? walk.current.token + 1 : walk.current.token;
      if (fresh) walk.current = { token, pages: [] };
      const page = await searchDataSectionHere(authFetch, initiativeId, { category: category.key, query, resume }, t);
      if (walk.current.token === token) walk.current = { token, pages: [...walk.current.pages, ...page.pages] };
      return {
        matches: page.matches.map((m: DataSearchMatch) => ({
          key: `${m.cursor ?? 'first'}#${m.index}`,
          field: m.title ?? m.field,
          snippet: m.snippet,
          cursor: m.cursor,
          index: m.index,
        })),
        scanned: page.scanned,
        cursor: page.resume,
      };
    },
    [authFetch, category.key, initiativeId, t],
  );

  const combined: DataCategory = { ...category, records: w.rows };

  return (
    <div className="flex flex-col gap-3">
      <SearchPanel<PanelMatch & { cursor: string | null; index: number }, string>
        label={t('search.dataPlaceholder')}
        unit="records"
        fetchBatch={searchSection}
        onOpen={(match) => {
          setHighlight(match.index);
          const at = walk.current.pages.findIndex((p) => p.cursor === match.cursor);
          const before = at > 0 ? walk.current.pages.slice(0, at) : [];
          void w.openAt(match.cursor, {
            cursors: before.map((p) => p.cursor),
            rows: before.reduce((n, p) => n + p.rows, 0),
          });
        }}
      />
      {(w.hasEarlier || w.trailTruncated) && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {w.hasEarlier && (
            <PageButton
              label={t('data.loadEarlier')}
              busyLabel={t('data.loadingMore')}
              busy={w.loading === 'earlier'}
              disabled={w.loading !== null}
              onClick={pageAway(w.loadEarlier)}
            />
          )}
          {w.trailTruncated && !w.hasEarlier && (
            <PageButton
              label={t('data.backToStart')}
              busyLabel={t('data.loadingMore')}
              busy={false}
              disabled={w.loading !== null}
              onClick={pageAway(w.reset)}
            />
          )}
        </div>
      )}
      <CategoryCard category={combined} columns={columns} highlight={highlight} />
      {(w.hasMore || w.rowsAbove > 0) && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-muted text-xs">{t('data.rowRange', { from: w.range.from, to: w.range.to })}</p>
          {w.hasMore && (
            <PageButton
              label={t('data.loadMore')}
              busyLabel={t('data.loadingMore')}
              busy={w.loading === 'more'}
              disabled={w.loading !== null}
              onClick={pageAway(w.loadMore)}
            />
          )}
          {error && (
            <p role="alert" className="text-danger-fg text-xs">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function FieldRow({ field, columns }: { field: DataField; columns: Columns }) {
  return (
    <div className="py-2 flex gap-2.5">
      <div className="w-9 shrink-0 flex justify-center pt-0.5">
        <FieldProtectionIcon field={field} />
      </div>
      <FieldBody field={field} columns={columns} />
    </div>
  );
}

function FieldProtectionIcon({ field }: { field: DataField }) {
  if (field.sealed) {
    return (
      <span className="flex flex-col items-center gap-1" data-testid="sealed-keys">
        <SealedKeyBadge />
        <OwnProtectionIcon field={field} />
      </span>
    );
  }
  if (field.fingerprintKey) {
    return (
      <span data-testid="fingerprint-key">
        <FingerprintKeyBadge />
      </span>
    );
  }
  return <OwnProtectionIcon field={field} />;
}

function OwnProtectionIcon({ field }: { field: DataField }) {
  const { t } = useTranslation();
  if (field.encKey) return <EncKeyBadge keyNum={field.encKey} />;
  if (!field.present) {
    return (
      <ProtectionTip label={t('data.notStoredTip')} lines={[t('data.notStoredBody')]}>
        <NoteMark name="close" fill="var(--color-red)" size={28} />
      </ProtectionTip>
    );
  }
  const isOneWay = !field.accessibleToAnyone;
  const label = t(isOneWay ? 'data.unlocked.oneWay.label' : 'data.unlocked.working.label');
  return (
    <ProtectionTip
      label={label}
      lines={[t(isOneWay ? 'data.unlocked.oneWay.body' : 'data.unlocked.working.body')]}
    >
      <NoteMark
        name={isOneWay ? 'oneWay' : 'gear'}
        fill="var(--mark-quiet)"
        secondaryFill="var(--color-surface)"
        size={isOneWay ? 27 : 30}
      />
    </ProtectionTip>
  );
}

function ProtectionTip({ label, lines, children }: { label: string; lines: string[]; children: ReactNode }) {
  return (
    <Tip
      trigger={children}
      triggerLabel={label}
      triggerClassName="mt-0.5 inline-flex items-center leading-none text-border cursor-help bg-transparent border-0 p-0"
      heading={label}
      lines={lines}
    />
  );
}

// A value this viewer may not see arrives from the server as a placeholder and is shown as withheld.
function FieldBody({ field: served, columns }: { field: DataField; columns: Columns }) {
  const { t } = useTranslation();
  const { field, openedText } = useOpenedOnDevice(served);
  return (
    <div className="min-w-0 flex-1 flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between sm:gap-3">
        <div className="min-w-0 sm:flex-1">
          <div className="flex items-center flex-wrap gap-2">
            <div className={`text-xs ${field.present ? 'text-muted' : 'text-red font-semibold'}`}>{renderCopy(t, field.label)}</div>
            {field.deletedOnLeave && <LeaveBadge />}
          </div>
          <div className="text-sm break-words">
            {!field.present ? (
              <span className="text-red italic">{t('data.notStored')}</span>
            ) : field.accessibleToYou ? (
              <span>{openedText ?? renderCopy(t, field.value)}</span>
            ) : (
              <span className="font-mono text-muted">
                {renderCopy(t, field.value)} <span className="not-italic text-[11px]">({t('data.withheld')})</span>
              </span>
            )}
          </div>
          {field.note && <div className="text-muted text-[11px] mt-0.5 leading-snug">{renderCopy(t, field.note)}</div>}
        </div>
        <div className="flex gap-3 shrink-0 sm:pt-0.5" aria-hidden="true">
          <Flag on={field.present} title={renderCopy(t, columns.present)} emphasize={!field.present} />
          <Flag on={field.accessibleToAnyone} title={renderCopy(t, columns.accessibleToAnyone)} emphasize={!field.present} />
          <Flag on={field.accessibleToYou} title={renderCopy(t, columns.accessibleToYou)} emphasize={!field.present} />
        </div>
        <span className="sr-only">
          {renderCopy(t, columns.present)}: {field.present ? t('data.yes') : t('data.no')}. {renderCopy(t, columns.accessibleToAnyone)}:{' '}
          {field.accessibleToAnyone ? t('data.yes') : t('data.no')}. {renderCopy(t, columns.accessibleToYou)}:{' '}
          {field.accessibleToYou ? t('data.yes') : t('data.no')}.
        </span>
    </div>
  );
}

// A sealed value this viewer may read is opened on this device with the same keys and checks as the screen
// that shows it, and then shown as visible to them. The server's copy stays sealed.
function useOpenedOnDevice(field: DataField): { field: DataField; openedText: string | null } {
  const initiativeId = useContext(DataTabInitiative);
  useOpenedFields();
  if (!field.opens || !initiativeId) return { field, openedText: null };
  const opened = openedField(field.opens, initiativeId);
  if (opened.state !== 'open') return { field, openedText: null };
  const channel = opened.history ? textChannelOf(field.opens) : null;
  const note = opened.history && field.opens.form === 'own-bookmark'
    ? 'data.inv.fieldNote.written-before-sealing-sealed-later-on-your-device-to-your-own-key'
    : channel ? historyNote(channel) : field.note;
  return { field: { ...field, value: opened.value ?? opened.text, accessibleToYou: true, note }, openedText: opened.value ? null : opened.text };
}

function textChannelOf(o: SealedOpening): 'all' | 'leads' | 'verified' | null {
  switch (o.form) {
    case 'text':
      return o.channel;
    case 'list':
      return o.items.map(textChannelOf).find((c) => c !== null) ?? null;
    case 'parts':
      return o.parts.map((p) => ('form' in p ? textChannelOf(p) : null)).find((c) => c !== null) ?? null;
    case 'copy':
      return Object.values(o.sealedParams).map(textChannelOf).find((c) => c !== null) ?? null;
    case 'within':
      return textChannelOf(o.part);
    default:
      return null;
  }
}

function historyNote(channel: 'all' | 'leads' | 'verified'): Copy {
  return channel === 'leads'
    ? 'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-rooms-key'
    : channel === 'verified'
      ? 'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-verified-chats-key'
      : 'data.inv.fieldNote.written-before-sealing-sealed-later-with-the-groups-key';
}

function LeaveBadge() {
  const { t } = useTranslation();
  return (
    <span className="shrink-0 font-mono text-[10px] font-bold uppercase tracking-wide text-red border border-red/50 rounded-sm px-1.5 py-0.5">
      {t('data.erasedIfYouLeave')}
    </span>
  );
}

function EncKeyBadge({ keyNum }: { keyNum: 1 | 2 }) {
  const { t } = useTranslation();
  const isContent = keyNum === 1;
  const tip = t(isContent ? 'data.encBadge.content' : 'data.encBadge.contact');
  return (
    <Tip
      trigger={
        <KeyGlyph keyNum={isContent ? 1 : 2} fill={isContent ? 'var(--color-gold)' : 'var(--color-gold-dim)'} className="h-9 w-9" />
      }
      triggerLabel={t('data.encBadge.aria', { key: keyNum })}
      triggerClassName={`inline-flex items-center cursor-help leading-none bg-transparent border-0 p-0 ${isContent ? 'text-gold' : 'text-muted'}`}
      heading={t('data.encBadge.aria', { key: keyNum })}
      lines={[tip]}
    />
  );
}

function SealedKeyBadge() {
  const { t } = useTranslation();
  return (
    <Tip
      trigger={<Mark name="keyQuatrefoil" fill="var(--color-plum)" className="h-9 w-9" />}
      triggerLabel={t('data.encBadge.sealedAria')}
      triggerClassName="inline-flex items-center cursor-help leading-none bg-transparent border-0 p-0 text-plum"
      heading={t('data.encBadge.sealedAria')}
      lines={[t('data.encBadge.sealed')]}
    />
  );
}

function FingerprintKeyBadge({ stacked = true }: { stacked?: boolean }) {
  const { t } = useTranslation();
  return (
    <Tip
      trigger={
        <span className="flex flex-col items-center gap-1">
          {stacked && <KeyGlyph keyNum={1} fill="var(--color-gold)" className="h-9 w-9" />}
          <NoteMark name="oneWay" fill="var(--color-gold)" secondaryFill="var(--color-surface)" size={27} />
        </span>
      }
      triggerLabel={t('data.unlocked.keyedOneWay.label')}
      triggerClassName="inline-flex items-center cursor-help leading-none bg-transparent border-0 p-0 text-border"
      heading={t('data.unlocked.keyedOneWay.label')}
      lines={[t('data.unlocked.keyedOneWay.body')]}
    />
  );
}

function EncKeyLegend() {
  const { t } = useTranslation();
  return (
    <p className="text-muted text-[11px] mt-2 flex items-start gap-1.5 leading-relaxed">
      <span className="shrink-0 inline-flex gap-1.5" aria-hidden="true">
        <KeyGlyph keyNum={1} fill="var(--color-gold)" className="h-8 w-8" />
        <KeyGlyph keyNum={2} fill="var(--color-gold-dim)" className="h-8 w-8" />
        <Mark name="keyQuatrefoil" fill="var(--color-plum)" className="h-8 w-8" />
      </span>
      <span>{withGlossary(t('data.encLegend'))}</span>
    </p>
  );
}

function UnlockedLegend() {
  const { t } = useTranslation();
  const items: Array<{ icon: ReactNode; label: string; body: string }> = [
    {
      icon: (
        <NoteMark
          name="oneWay"
          className="text-border"
          fill="var(--mark-quiet)"
          secondaryFill="var(--color-surface)"
          size={27}
        />
      ),
      label: t('data.unlocked.oneWay.label'),
      body: t('data.unlocked.oneWay.body'),
    },
    {
      icon: (
        <span className="flex flex-col items-center gap-0.5">
          <KeyGlyph keyNum={1} fill="var(--color-gold)" className="h-6 w-6" />
          <NoteMark name="oneWay" className="text-border" fill="var(--color-gold)" secondaryFill="var(--color-surface)" size={22} />
        </span>
      ),
      label: t('data.unlocked.keyedOneWay.label'),
      body: t('data.unlocked.keyedOneWay.body'),
    },
    {
      icon: <NoteMark name="gear" className="text-border" fill="var(--mark-quiet)" size={30} />,
      label: t('data.unlocked.working.label'),
      body: t('data.unlocked.working.body'),
    },
  ];
  return (
    <div className="text-muted text-[11px] mt-2 leading-relaxed">
      <p className="mb-1.5">{t('data.unlocked.intro')}</p>
      <div className="flex flex-col gap-1.5">
        {items.map((it, i) => (
          <p key={i} className="flex items-start gap-1.5">
            <span aria-hidden="true" className="shrink-0 mt-0.5 text-muted">
              {it.icon}
            </span>
            <span>
              <span className="font-semibold text-text">{it.label}</span> — {it.body}
            </span>
          </p>
        ))}
      </div>
      <p className="mt-1.5">{t('data.unlocked.note')}</p>
    </div>
  );
}

const CHIP_DARK_INK = '#16140f';
const CHIP_LIGHT_INK = '#f7f3e8';

function relativeLuminance(hex: string): number {
  const n = parseInt(hex, 16);
  const chan = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

const contrastRatio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

function inkOnColor(cssColor: string): string {
  let value = cssColor.trim();
  const varName = /^var\((--[\w-]+)\)$/.exec(value)?.[1];
  if (varName) {
    if (typeof getComputedStyle === 'undefined') return CHIP_DARK_INK;
    value = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1];
  if (!hex) return CHIP_DARK_INK;
  const L = relativeLuminance(hex);
  const darkL = relativeLuminance('16140f');
  const lightL = relativeLuminance('f7f3e8');
  return contrastRatio(L, darkL) >= contrastRatio(L, lightL) ? CHIP_DARK_INK : CHIP_LIGHT_INK;
}

function keyStyle(keyNum: DataKeyNum) {
  if (keyNum === 'e2ee') return { fill: 'var(--color-plum)' };
  return keyNum === 1 ? { fill: 'var(--color-gold)' } : { fill: 'var(--color-gold-dim)' };
}

function KeyMark({ keyNum, className }: { keyNum: DataKeyNum; className: string }) {
  const s = keyStyle(keyNum);
  return keyNum === 'e2ee' ? (
    <Mark name="keyQuatrefoil" fill={s.fill} className={className} />
  ) : (
    <KeyGlyph keyNum={keyNum} fill={s.fill} className={className} />
  );
}

const PICKABLE_KEYS: readonly DataKeyNum[] = [1, 2, 'e2ee'];

const KEY_LABEL: Record<string, string> = { 1: 'data.keyView.key1', 2: 'data.keyView.key2', e2ee: 'data.keyView.keyE2ee' };

function KeyPickerDialog({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (keyNum: DataKeyNum) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onClose={onClose} maxWidthClass="max-w-lg" dismissOnBackdrop>
      <h2 className="font-display text-lg font-semibold mb-1">{t('data.keyView.pickTitle')}</h2>
      <p className="text-muted text-[13px] leading-relaxed mb-4">
        {t('data.keyView.pickBody')}
      </p>
      <div className="flex flex-wrap gap-3">
        {PICKABLE_KEYS.map((keyNum) => (
          <button
            key={keyNum}
            type="button"
            onClick={() => onPick(keyNum)}
            className="flex-1 basis-28 flex flex-col items-center gap-1.5 border-2 border-border rounded-md p-4 bg-surface hover:bg-bg hover:-translate-y-0.5 transition cursor-pointer shadow-[3px_3px_0_var(--color-border)]"
          >
            <KeyMark keyNum={keyNum} className="h-14 w-14" />
            <span className="font-semibold text-sm text-center">{t(KEY_LABEL[keyNum])}</span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

type KeyRow = { field: DataField; categoryTitle: string; color: string };

// Everything one key protects, across every section, as the server pages it for this viewer, with the true
// total.
function KeyView({
  keyNum,
  initiativeId,
  categoryOrder,
  columns,
  onClose,
  shelf,
}: {
  keyNum: DataKeyNum;
  initiativeId: string;
  categoryOrder: string[];
  columns: Columns;
  onClose: () => void;
  shelf: ShelfGrid;
}) {
  const { t } = useTranslation();
  const folderColor = useFolderColor();
  const { authFetch } = useAuth();
  const s = keyStyle(keyNum);

  const query = useQuery({
    queryKey: ['initiative-data-key', initiativeId, keyNum],
    queryFn: () => getDataKeyView(authFetch, initiativeId, keyNum),
  });
  const fetchPage = useCallback(
    async (cursor: string | null) => {
      const page = await getDataKeyView(authFetch, initiativeId, keyNum, cursor);
      return { rows: page.rows, cursor: page.cursor, hasMore: page.hasMore };
    },
    [authFetch, initiativeId, keyNum],
  );
  const firstRows = query.data?.rows;
  const first = useMemo(
    () =>
      firstRows
        ? { rows: firstRows, cursor: query.data?.cursor ?? null, hasMore: Boolean(query.data?.hasMore) }
        : null,
    [firstRows, query.data?.cursor, query.data?.hasMore],
  );
  const w = useWindowedPages<DataKeyViewRow>(first, fetchPage);
  const rows = w.rows;
  const error = w.error ? describeError(t, w.error, 'data.error') : '';

  return (
    <OpenFolder
      color={s.fill}
      title={keyNum === 'e2ee' ? t('data.keyView.titleE2ee') : t('data.keyView.title', { n: keyNum })}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <span className="inline-flex items-center gap-2">
          <KeyMark keyNum={keyNum} className="h-9 w-9 shrink-0" />
          <span className="text-[13px] text-muted">
            {t(keyNum === 'e2ee' ? 'data.encBadge.sealed' : keyNum === 1 ? 'data.encBadge.content' : 'data.encBadge.contact')}
            {keyNum === 1 && <span className="block mt-1">{t('data.keyView.key1Fingerprints')}</span>}
          </span>
        </span>
        <button
          type="button"
          onClick={onClose}
          className="mark-lift inline-flex items-center gap-1 font-body text-sm px-3 py-1.5 rounded-md border border-border text-muted hover:text-text cursor-pointer"
        >
          <Mark name="arrowLeft" className="h-3.5 w-auto shrink-0" fill="var(--mark-quiet)" />
          {t('data.keyView.back')}
        </button>
      </div>
      {query.isLoading ? (
        <p className="text-muted text-[13px]">{t('data.loadingMore')}</p>
      ) : query.isError ? (
        <p role="alert" className="text-danger-fg text-[13px]">{describeError(t, query.error, 'data.error')}</p>
      ) : rows.length === 0 ? (
        <p className="text-muted text-[13px]">{t('data.keyView.empty')}</p>
      ) : (
        <>
          {(w.hasEarlier || w.trailTruncated) && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              {w.hasEarlier && (
                <PageButton
                  label={t('data.loadEarlier')}
                  busyLabel={t('data.loadingMore')}
                  busy={w.loading === 'earlier'}
                  disabled={w.loading !== null}
                  onClick={w.loadEarlier}
                />
              )}
              {w.trailTruncated && !w.hasEarlier && (
                <PageButton
                  label={t('data.backToStart')}
                  busyLabel={t('data.loadingMore')}
                  busy={false}
                  disabled={w.loading !== null}
                  onClick={w.reset}
                />
              )}
            </div>
          )}
          <div className="flex flex-col divide-y divide-border">
            {rows.map((row, i) => (
              <KeyFieldRow
                key={i}
                row={{
                  field: row.field,
                  categoryTitle: renderCopy(t, row.categoryTitle),
                  color: folderColor(Math.max(0, categoryOrder.indexOf(row.categoryKey)), categoryOrder.length, shelf),
                }}
                columns={columns}
              />
            ))}
          </div>
          <p className="text-muted text-xs mt-3">
            {t('data.keyView.count', {
              from: w.range.from,
              to: w.range.to,
              total: query.data?.total ?? rows.length,
            })}
          </p>
          {(w.hasMore || error) && (
            <div className="mt-3 flex flex-col items-start gap-2">
              {w.hasMore && (
                <PageButton
                  label={t('data.loadMore')}
                  busyLabel={t('data.loadingMore')}
                  busy={w.loading === 'more'}
                  disabled={w.loading !== null}
                  onClick={w.loadMore}
                />
              )}
              {error && (
                <p role="alert" className="text-danger-fg text-xs">
                  {error}
                </p>
              )}
            </div>
          )}
        </>
      )}
      <p className="text-muted text-[11px] mt-3 leading-relaxed">{t('data.keyView.note')}</p>
    </OpenFolder>
  );
}

function KeyFieldRow({ row, columns }: { row: KeyRow; columns: Columns }) {
  useTheme();
  const { field, categoryTitle, color } = row;
  return (
    <div className="py-2 flex gap-2.5">
      <div className="w-24 sm:w-28 shrink-0 pt-0.5">
        <span
          className="inline-block max-w-full rounded-[3px] border border-border px-1.5 py-0.5 text-[11px] font-semibold leading-tight break-words"
          style={{ backgroundColor: color, color: inkOnColor(color) }}
        >
          {categoryTitle}
        </span>
        {field.fingerprintKey && (
          <div className="mt-1.5" data-testid="key-view-fingerprint">
            <FingerprintKeyBadge stacked={false} />
          </div>
        )}
      </div>
      <FieldBody field={field} columns={columns} />
    </div>
  );
}

function Flag({ on, title, emphasize = false }: { on: boolean; title: string; emphasize?: boolean }) {
  return (
    <span className="flex flex-col items-center gap-0.5 w-[4.5rem] text-center">
      <YesNo on={on} emphasize={emphasize} />
      <span className={`text-[10px] leading-tight ${emphasize ? 'text-red' : 'text-muted'}`}>{title}</span>
    </span>
  );
}
