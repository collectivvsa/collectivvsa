// The formatted document editor. Each block is edited in place, and only the blocks the author changed are
// written back as markdown. It sends nothing itself.
import { createElement, memo, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Token } from 'marked';
import { Mark } from '../../components/marks';
import { blockChildren, hostTagFor } from './blockDom';
import { PAGE_META_CLASS, PAGE_TITLE_CLASS, PageDivider, PaperSheet } from './BookPage';
import { addColumn, addRow, cellAt, columnCount, removeColumn, removeRow, rowsOf } from './tableOps';
import {
  applyEdit,
  blockToMarkdown,
  convertBlock,
  emptyParagraph,
  markdownFromDom,
  parseBlocks,
  serializeBlocks,
  spaceBlock,
  type Block,
  type BlockKind,
} from './documentModel';
import {
  applyLink,
  clipTo,
  isLinkActive,
  isMarkActive,
  removeLink,
  toggleMark,
  type InlineMark,
} from './inlineFormat';

type EditorBlock = Block & { rev: number };
type FocusTarget = { id: string; at: 'start' | 'end' | number };

const MERGEABLE = new Set(['paragraph', 'heading', 'quote']);
const BLOCK_TOOLS = new Set(['paragraph', 'heading', 'quote', 'table', 'hr', 'code', 'list']);
const kindKeyOf = (kind: BlockKind) => JSON.stringify(kind);

function withRev(blocks: Block[]): EditorBlock[] {
  return blocks.map((b) => ({ ...b, rev: 0 }));
}

function markEmpty(el: HTMLElement): void {
  const empty = !(el.textContent ?? '').trim();
  if (empty) el.setAttribute('data-empty', '');
  else el.removeAttribute('data-empty');
}

function caretHost(el: HTMLElement, at: 'start' | 'end' | number): HTMLElement {
  if (typeof at === 'number') return el;
  const leaves = el.querySelectorAll('li, td, th');
  if (!leaves.length) return el;
  return (at === 'start' ? leaves[0] : leaves[leaves.length - 1]) as HTMLElement;
}

function placeCaret(host: HTMLElement, at: 'start' | 'end' | number): void {
  const el = caretHost(host, at);
  el.focus();
  if (!el.isContentEditable) host.focus();
  const doc = el.ownerDocument;
  const range = doc.createRange();
  if (typeof at === 'number') {
    range.setStart(el, Math.min(at, el.childNodes.length));
    range.collapse(true);
  } else {
    range.selectNodeContents(el);
    range.collapse(at === 'start');
  }
  const sel = doc.defaultView?.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

function caretAtStart(el: HTMLElement): boolean {
  const sel = el.ownerDocument.defaultView?.getSelection();
  if (!sel || !sel.isCollapsed || sel.rangeCount === 0) return false;
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return false;
  const probe = el.ownerDocument.createRange();
  probe.selectNodeContents(el);
  probe.setEnd(range.startContainer, range.startOffset);
  return probe.toString().length === 0;
}

function closestTag(node: Node | null, tag: string, host: HTMLElement): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== host) {
    if (cur.nodeType === 1 && (cur as HTMLElement).tagName === tag) return cur as HTMLElement;
    cur = cur.parentNode;
  }
  return null;
}

function insertTextAtCaret(el: HTMLElement, text: string): void {
  const sel = el.ownerDocument.defaultView?.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const node = el.ownerDocument.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function insertNodesAtCaret(el: HTMLElement, nodes: Node[]): void {
  const sel = el.ownerDocument.defaultView?.getSelection();
  if (!sel || sel.rangeCount === 0) {
    for (const n of nodes) el.appendChild(n);
    return;
  }
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const frag = el.ownerDocument.createDocumentFragment();
  for (const n of nodes) frag.appendChild(n);
  const last = frag.lastChild;
  range.insertNode(frag);
  if (last) {
    range.setStartAfter(last);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

function normalizeUrl(raw: string): string {
  const url = raw.trim();
  if (!url) return '';
  return /^(https?:|mailto:)/i.test(url) ? url : `https://${url}`;
}

type BlockHandlers = {
  register: (id: string, el: HTMLElement | null) => void;
  onInput: (id: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>, id: string) => void;
  onPaste: (e: React.ClipboardEvent<HTMLElement>, id: string) => void;
  onSelect: (id: string) => void;
};

type BlockViewProps = {
  id: string;
  selectRuleHint?: string;
  rev: number;
  kindKey: string;
  kind: BlockKind;
  token: Token;
  placeholder?: string;
  handlers: BlockHandlers;
};

const BlockView = memo(
  function BlockView({ id, kind, token, placeholder, handlers, selectRuleHint }: BlockViewProps) {
    const ref = useRef<HTMLElement | null>(null);

    useEffect(() => {
      const el = ref.current;
      if (!el) return;
      el.replaceChildren(...blockChildren(token, kind, el.ownerDocument));
      markEmpty(el);
    }, []);

    const editable = kind.type !== 'hr';
    return createElement(hostTagFor(kind) as 'p', {
      ref: (el: HTMLElement | null) => {
        ref.current = el;
        handlers.register(id, el);
      },
      contentEditable: editable,
      suppressContentEditableWarning: true,
      spellCheck: kind.type !== 'code',
      'data-block-id': id,
      tabIndex: editable ? undefined : 0,
      className: [kind.type === 'quote' ? 'doc-quote' : '', editable ? '' : 'cursor-pointer'].filter(Boolean).join(' ') || undefined,
      title: editable ? undefined : selectRuleHint,
      ...(placeholder ? { 'data-placeholder': placeholder } : {}),
      onInput: editable ? () => handlers.onInput(id) : undefined,
      onKeyDown: editable ? (e: React.KeyboardEvent<HTMLElement>) => handlers.onKeyDown(e, id) : undefined,
      onPaste: editable ? (e: React.ClipboardEvent<HTMLElement>) => handlers.onPaste(e, id) : undefined,
      onKeyUp: editable ? () => handlers.onSelect(id) : undefined,
      onMouseUp: editable ? () => handlers.onSelect(id) : undefined,
      onClick: () => handlers.onSelect(id),
      onFocus: () => handlers.onSelect(id),
    });
  },
  (a, b) => a.id === b.id && a.rev === b.rev && a.kindKey === b.kindKey,
);

type CaretState = {
  id: string;
  kind: BlockKind;
  marks: Record<InlineMark, boolean>;
  link: boolean;
};

function ToolButton({
  label,
  glyph,
  pressed,
  onPress,
  wide,
}: {
  label: string;
  glyph: React.ReactNode;
  pressed?: boolean;
  onPress: () => void;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      className={`h-7 ${wide ? 'px-2' : 'w-7'} shrink-0 rounded border text-[13px] leading-none flex items-center justify-center cursor-pointer transition-colors ${
        pressed ? 'border-gold bg-gold/20 text-fg' : 'border-border/60 hover:bg-border/10'
      }`}
    >
      {glyph}
    </button>
  );
}

export function RichTextEditor({
  value,
  onChange,
  placeholder,
  pageTitle,
  onPageTitleChange,
  pageMeta,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  pageTitle?: string;
  onPageTitleChange?: (v: string) => void;
  pageMeta?: string;
}) {
  const { t } = useTranslation();

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const blocksRef = useRef<EditorBlock[] | null>(null);
  if (blocksRef.current === null) {
    const parsed = withRev(parseBlocks(value));
    blocksRef.current = parsed.some((b) => b.kind.type !== 'space')
      ? parsed
      :
        [{ ...emptyParagraph(), text: '\n', rev: 0 }];
  }

  const [structure, setStructure] = useState(0);
  const hosts = useRef(new Map<string, HTMLElement>());
  const focusAfter = useRef<FocusTarget | null>(null);
  const [caret, setCaret] = useState<CaretState | null>(null);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const savedRange = useRef<Range | null>(null);
  const linkInput = useRef<HTMLInputElement | null>(null);
  const linkOpen = linkDraft !== null;

  useEffect(() => {
    if (linkOpen) linkInput.current?.focus();
  }, [linkOpen]);

  const titleRef = useRef<HTMLSpanElement | null>(null);
  const titleOnMount = useRef(pageTitle ?? '');
  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.textContent = titleOnMount.current;
    markEmpty(el);
  }, []);

  const blocks = blocksRef.current;
  const emit = (next: EditorBlock[]) => onChangeRef.current(serializeBlocks(next));

  const normalizeTail = (before: EditorBlock[], next: EditorBlock[]): EditorBlock[] => {
    const previousLast = [...before].reverse().find((b) => b.kind.type !== 'space');
    const wanted = (previousLast ? /\n*$/.exec(previousLast.text)![0] : '') || '\n';
    let lastContent = -1;
    next.forEach((b, i) => {
      if (b.kind.type !== 'space') lastContent = i;
    });
    return next.map((b, i) => {
      if (b.kind.type === 'space') return b;
      const body = b.text.replace(/\n+$/, '');
      return { ...b, text: i === lastContent && body ? body + wanted : body };
    });
  };

  const restructure = (proposed: EditorBlock[], focus?: FocusTarget) => {
    const next = normalizeTail(blocksRef.current!, proposed);
    blocksRef.current = next;
    focusAfter.current = focus ?? null;
    setStructure((n) => n + 1);
    emit(next);
  };

  useEffect(() => {
    const want = focusAfter.current;
    if (!want) return;
    focusAfter.current = null;
    const el = hosts.current.get(want.id);
    if (el) placeCaret(el, want.at);
  }, [structure]);

  const indexOf = (id: string) => blocksRef.current!.findIndex((b) => b.id === id);
  const hostOf = (id: string) => hosts.current.get(id);
  const newParagraph = (): EditorBlock => ({ ...emptyParagraph(), rev: 0 });
  const newSpace = (): EditorBlock => ({ ...spaceBlock(), rev: 0 });

  const blockOfKind = (kind: BlockKind): EditorBlock => {
    const base = newParagraph();
    return { ...base, ...convertBlock(base, document.createElement('div'), kind), rev: 0 };
  };

  const reserialize = (id: string) => {
    const el = hostOf(id);
    const list = blocksRef.current!;
    const i = indexOf(id);
    if (!el || i < 0) return;
    list[i] = { ...list[i]!, ...applyEdit(list[i]!, el) };
    markEmpty(el);
    emit(list);
  };

  const refreshCaret = (id: string) => {
    const el = hostOf(id);
    const block = blocksRef.current!.find((b) => b.id === id);
    if (!el || !block) return;
    setCaret({
      id,
      kind: block.kind,
      marks: {
        strong: isMarkActive('strong', el),
        em: isMarkActive('em', el),
        del: isMarkActive('del', el),
        code: isMarkActive('code', el),
      },
      link: isLinkActive(el),
    });
  };

  const toggleInline = (mark: InlineMark) => {
    const sel = window.getSelection();
    const ordered = blocksRef.current!.map((b) => hostOf(b.id)).filter((h): h is HTMLElement => Boolean(h));
    const touched = sel && sel.rangeCount ? ordered.filter((h) => sel.getRangeAt(0).intersectsNode(h)) : [];

    if (touched.length > 1 && sel) {
      const range = sel.getRangeAt(0);
      for (const host of [...touched].reverse()) {
        const sub = clipTo(range, host, document);
        sel.removeAllRanges();
        sel.addRange(sub);
        if (toggleMark(mark, host)) reserialize(host.dataset.blockId!);
      }
      if (caret) refreshCaret(caret.id);
      return;
    }

    const host = touched[0] ?? (caret ? hostOf(caret.id) : undefined);
    if (!host) return;
    if (toggleMark(mark, host)) reserialize(host.dataset.blockId!);
    refreshCaret(host.dataset.blockId!);
  };

  const setKind = (kind: BlockKind) => {
    if (!caret) return;
    const el = hostOf(caret.id);
    const i = indexOf(caret.id);
    if (!el || i < 0) return;
    const list = [...blocksRef.current!];
    list[i] = { ...list[i]!, ...convertBlock(list[i]!, el, kind), rev: list[i]!.rev + 1 };
    restructure(list, { id: caret.id, at: 'end' });
  };

  const insertBlock = (kind: BlockKind) => {
    const list = [...blocksRef.current!];
    const i = caret ? indexOf(caret.id) : list.length - 1;
    const el = caret ? hostOf(caret.id) : undefined;
    const reusable = el && i >= 0 && !(el.textContent ?? '').trim();

    const needsTrailer = kind.type === 'hr' || kind.type === 'table';
    const trailer = needsTrailer ? [newSpace(), newParagraph()] : [];
    const caretGoesAfter = kind.type === 'hr';

    if (reusable) {
      list[i] = { ...list[i]!, ...convertBlock(list[i]!, el, kind), rev: list[i]!.rev + 1 };
      list.splice(i + 1, 0, ...trailer);
      restructure(list, { id: caretGoesAfter && trailer.length ? trailer[1]!.id : list[i]!.id, at: 'start' });
      return;
    }
    const fresh = blockOfKind(kind);
    list.splice(i + 1, 0, newSpace(), fresh, ...trailer);
    restructure(list, { id: caretGoesAfter && trailer.length ? trailer[1]!.id : fresh.id, at: 'start' });
  };

  const openLinkEditor = () => {
    const sel = window.getSelection();
    savedRange.current = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    setLinkDraft('');
  };

  const commitLink = () => {
    const draft = linkDraft ?? '';
    setLinkDraft(null);
    const host = caret ? hostOf(caret.id) : undefined;
    if (!host) return;
    const url = normalizeUrl(draft);
    if (savedRange.current) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(savedRange.current);
    }
    if (url && applyLink(url, host)) reserialize(caret!.id);
    refreshCaret(caret!.id);
  };

  const unlink = () => {
    const host = caret ? hostOf(caret.id) : undefined;
    if (!host) return;
    if (removeLink(host)) reserialize(caret!.id);
    refreshCaret(caret!.id);
  };

  const splitAtCaret = (id: string) => {
    const el = hostOf(id);
    const i = indexOf(id);
    if (!el || i < 0) return;
    const sel = window.getSelection();
    let tailMd = '';
    if (sel && sel.rangeCount && el.contains(sel.getRangeAt(0).endContainer)) {
      const r = sel.getRangeAt(0);
      const tail = document.createRange();
      tail.selectNodeContents(el);
      tail.setStart(r.endContainer, r.endOffset);
      const holder = document.createElement('div');
      holder.appendChild(tail.extractContents());
      tailMd = blockToMarkdown(holder, { type: 'paragraph' });
    }
    const list = [...blocksRef.current!];
    list[i] = { ...list[i]!, ...applyEdit(list[i]!, el) };
    markEmpty(el);
    const tail = tailMd.trim() ? withRev(parseBlocks(tailMd))[0]! : newParagraph();
    list.splice(i + 1, 0, newSpace(), tail);
    restructure(list, { id: tail.id, at: 'start' });
  };

  const joinBackwards = (id: string) => {
    const list = blocksRef.current!;
    const i = indexOf(id);
    const el = hostOf(id);
    if (!el || i < 0) return false;
    let p = i - 1;
    while (p >= 0 && list[p]!.kind.type === 'space') p -= 1;
    if (p < 0) return false;
    const prev = list[p]!;
    const prevEl = hostOf(prev.id);
    const empty = !(el.textContent ?? '').trim();
    const canMerge = Boolean(prevEl) && MERGEABLE.has(prev.kind.type) && MERGEABLE.has(list[i]!.kind.type);
    if (!empty && !canMerge) return false;

    const junction = prevEl ? prevEl.childNodes.length : 0;
    if (!empty && prevEl) while (el.firstChild) prevEl.appendChild(el.firstChild);

    const next = list.filter((_, idx) => idx !== i && !(idx > p && idx < i));
    const pi = next.findIndex((b) => b.id === prev.id);
    if (prevEl && pi >= 0) {
      next[pi] = { ...next[pi]!, ...applyEdit(next[pi]!, prevEl) };
      markEmpty(prevEl);
    }
    restructure(next, { id: prev.id, at: empty ? 'end' : junction });
    return true;
  };

  const deleteBlock = (id: string) => {
    const list = blocksRef.current!;
    const i = indexOf(id);
    if (i < 0) return;
    const drop = new Set<number>([i]);
    if (i > 0 && list[i - 1]!.kind.type === 'space') drop.add(i - 1);
    else if (i + 1 < list.length && list[i + 1]!.kind.type === 'space') drop.add(i + 1);

    const before = [...list].slice(0, i).reverse().find((b) => b.kind.type !== 'space');
    const after = list.slice(i + 1).find((b) => b.kind.type !== 'space');
    let next = list.filter((_, idx) => !drop.has(idx));
    let focus = (before ?? after)?.id;
    if (!next.some((b) => b.kind.type !== 'space')) {
      const fresh: EditorBlock = { ...emptyParagraph(), text: '\n', rev: 0 };
      next = [fresh];
      focus = fresh.id;
    }
    restructure(next, focus ? { id: focus, at: 'end' } : undefined);
  };

  const onTable = (fn: (table: HTMLElement, at: { row: number; column: number } | null) => void) => {
    if (!caret || caret.kind.type !== 'table') return;
    const el = hostOf(caret.id);
    if (!el) return;
    const sel = window.getSelection();
    const at = sel && sel.rangeCount ? cellAt(el, sel.getRangeAt(0).startContainer) : null;
    fn(el, at);
    reserialize(caret.id);
    refreshCaret(caret.id);
  };

  const paragraphAfter = (id: string) => {
    const list = [...blocksRef.current!];
    const i = indexOf(id);
    if (i < 0) return;
    const para = newParagraph();
    list.splice(i + 1, 0, newSpace(), para);
    restructure(list, { id: para.id, at: 'start' });
  };

  const tableActions = {
    addRow: () =>
      onTable((table, at) => {
        const row = addRow(table, at?.row);
        if (row?.firstElementChild) placeCaret(row.firstElementChild as HTMLElement, 'start');
      }),
    removeRow: () => onTable((table, at) => void removeRow(table, at?.row ?? rowsOf(table).length - 1)),
    addColumn: () =>
      onTable((table, at) => {
        addColumn(table, at?.column);
      }),
    removeColumn: () => onTable((table, at) => void removeColumn(table, at?.column ?? columnCount(table) - 1)),
  };

  const moveCell = (el: HTMLElement, id: string, back: boolean) => {
    const cells = Array.from(el.querySelectorAll('th, td')) as HTMLElement[];
    const sel = window.getSelection();
    const current =
      sel && sel.rangeCount ? cells.find((c) => c.contains(sel.getRangeAt(0).startContainer)) : undefined;
    const idx = current ? cells.indexOf(current) : -1;
    if (back) {
      if (idx > 0) placeCaret(cells[idx - 1]!, 'end');
      return;
    }
    if (idx >= 0 && idx < cells.length - 1) {
      placeCaret(cells[idx + 1]!, 'end');
      return;
    }
    const body = el.querySelector('tbody') ?? el;
    const columns = el.querySelector('tr')?.children.length ?? 1;
    const row = document.createElement('tr');
    for (let c = 0; c < columns; c += 1) row.appendChild(document.createElement('td'));
    body.appendChild(row);
    reserialize(id);
    placeCaret(row.firstElementChild as HTMLElement, 'start');
  };

  const indentItem = (el: HTMLElement, id: string, out: boolean) => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const li = closestTag(sel.getRangeAt(0).startContainer, 'LI', el);
    if (!li) return;
    const list = li.parentElement;
    if (!list) return;
    if (out) {
      const parentItem = list.parentElement;
      if (parentItem?.tagName !== 'LI') return;
      parentItem.parentElement?.insertBefore(li, parentItem.nextSibling);
      if (!list.children.length) list.remove();
    } else {
      const prev = li.previousElementSibling;
      if (!prev) return;
      let sub = Array.from(prev.children).find((c) => c.tagName === 'UL' || c.tagName === 'OL');
      if (!sub) {
        sub = document.createElement(list.tagName);
        prev.appendChild(sub);
      }
      sub.appendChild(li);
    }
    reserialize(id);
    placeCaret(li, 'end');
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>, id: string) => {
    const el = hostOf(id);
    const block = blocksRef.current!.find((b) => b.id === id);
    if (!el || !block) return;

    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (key === 'b' || key === 'i' || key === 'k') {
        e.preventDefault();
        if (key === 'b') toggleInline('strong');
        else if (key === 'i') toggleInline('em');
        else openLinkEditor();
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      if (block.kind.type === 'list') {
        const sel = window.getSelection();
        const li = sel && sel.rangeCount ? closestTag(sel.getRangeAt(0).startContainer, 'LI', el) : null;
        if (li && !(li.textContent ?? '').trim() && li === el.lastElementChild) {
          e.preventDefault();
          li.remove();
          const list = [...blocksRef.current!];
          const i = indexOf(id);
          list[i] = { ...list[i]!, ...applyEdit(list[i]!, el) };
          const para = newParagraph();
          list.splice(i + 1, 0, newSpace(), para);
          restructure(list, { id: para.id, at: 'start' });
        }
        return;
      }
      if (block.kind.type === 'code') {
        e.preventDefault();
        insertTextAtCaret(el, '\n');
        reserialize(id);
        return;
      }
      if (block.kind.type === 'table') {
        e.preventDefault();
        return;
      }
      e.preventDefault();
      splitAtCaret(id);
      return;
    }

    if (e.key === 'Backspace' && caretAtStart(el) && block.kind.type !== 'table') {
      if (joinBackwards(id)) e.preventDefault();
      return;
    }

    if (e.key === 'Tab') {
      if (block.kind.type === 'table') {
        e.preventDefault();
        moveCell(el, id, e.shiftKey);
        return;
      }
      if (block.kind.type === 'list') {
        e.preventDefault();
        indentItem(el, id, e.shiftKey);
      }
    }
  };

  // Pasted markup is parsed into a separate, inert document that loads and runs nothing, and only markdown
  // is kept from it. Pasted plain text is kept as literal text.
  const onPaste = (e: React.ClipboardEvent<HTMLElement>, id: string) => {
    const el = hostOf(id);
    if (!el) return;
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain');
    if (!html && !text) return;
    e.preventDefault();

    let md: string;
    if (html) {
      const holder = new DOMParser().parseFromString(html, 'text/html').body;
      md = markdownFromDom(holder);
    } else {
      md = text
        .split(/\n{2,}/)
        .map((para) => {
          const holder = document.createElement('div');
          holder.textContent = para.replace(/\n/g, ' ');
          return blockToMarkdown(holder, { type: 'paragraph' });
        })
        .join('\n');
    }

    const pastedBlocks = parseBlocks(md).filter((b) => b.kind.type !== 'space');
    if (!pastedBlocks.length) return;

    if (pastedBlocks.length === 1 && pastedBlocks[0]!.kind.type === 'paragraph' && block(id)?.kind.type !== 'code') {
      const only = pastedBlocks[0]!;
      insertNodesAtCaret(el, blockChildren(only.token, only.kind, document));
      reserialize(id);
      return;
    }

    const list = [...blocksRef.current!];
    const i = indexOf(id);
    list[i] = { ...list[i]!, ...applyEdit(list[i]!, el) };
    const inserted = withRev(pastedBlocks).flatMap((b) => [newSpace(), b]);
    list.splice(i + 1, 0, ...inserted);
    restructure(list, { id: inserted[inserted.length - 1]!.id, at: 'end' });
  };

  function block(id: string) {
    return blocksRef.current!.find((b) => b.id === id);
  }

  const live = useRef({ reserialize, onKeyDown, onPaste, refreshCaret });
  live.current = { reserialize, onKeyDown, onPaste, refreshCaret };

  const handlers = useMemo<BlockHandlers>(
    () => ({
      register: (id, el) => {
        if (el) hosts.current.set(id, el);
        else hosts.current.delete(id);
      },
      onInput: (id) => live.current.reserialize(id),
      onKeyDown: (e, id) => live.current.onKeyDown(e, id),
      onPaste: (e, id) => live.current.onPaste(e, id),
      onSelect: (id) => live.current.refreshCaret(id),
    }),
    [],
  );

  const visible = blocks.filter((b) => b.kind.type !== 'space');
  const kind = caret?.kind;
  const isKind = (probe: BlockKind) => (kind ? kindKeyOf(kind) === kindKeyOf(probe) : false);

  return (
    <div className="flex flex-col gap-2">
      <div className="sticky top-0 z-20 rounded-md border border-border bg-surface shadow-[0_3px_0_var(--color-border)]">
      <div className="flex flex-wrap items-center gap-1 p-1">
        <ToolButton
          label={t('documents.editor.bold')}
          glyph={<span className="font-bold">{t('documents.editor.boldGlyph')}</span>}
          pressed={caret?.marks.strong}
          onPress={() => toggleInline('strong')}
        />
        <ToolButton
          label={t('documents.editor.italic')}
          glyph={<span className="italic font-serif">{t('documents.editor.italicGlyph')}</span>}
          pressed={caret?.marks.em}
          onPress={() => toggleInline('em')}
        />
        <ToolButton
          label={t('documents.editor.strikethrough')}
          glyph={<span className="line-through">{t('documents.editor.strikeGlyph')}</span>}
          pressed={caret?.marks.del}
          onPress={() => toggleInline('del')}
        />
        <ToolButton
          label={t('documents.editor.inlineCode')}
          glyph={<span className="font-mono text-[11px]">{'{ }'}</span>}
          pressed={caret?.marks.code}
          onPress={() => toggleInline('code')}
        />
        <ToolButton
          label={caret?.link ? t('documents.editor.unlink') : t('documents.editor.link')}
          glyph={
            <Mark name="link" className="h-4 w-auto" fill="var(--color-surface)" />
          }
          pressed={caret?.link}
          onPress={() => (caret?.link ? unlink() : openLinkEditor())}
        />

        <span className="mx-1 h-5 w-px bg-border/40" aria-hidden="true" />

        <ToolButton
          label={t('documents.editor.body')}
          glyph={<span>{t('documents.editor.bodyGlyph')}</span>}
          pressed={isKind({ type: 'paragraph' })}
          onPress={() => setKind({ type: 'paragraph' })}
          wide
        />
        {[1, 2, 3].map((depth) => (
          <ToolButton
            key={depth}
            label={t('documents.editor.heading', { depth })}
            glyph={<span className="font-display font-bold">{`H${depth}`}</span>}
            pressed={isKind({ type: 'heading', depth })}
            onPress={() => setKind({ type: 'heading', depth })}
            wide
          />
        ))}

        <span className="mx-1 h-5 w-px bg-border/40" aria-hidden="true" />

        <ToolButton
          label={t('documents.editor.bulletList')}
          glyph={<span>&bull;</span>}
          pressed={isKind({ type: 'list', ordered: false })}
          onPress={() => setKind({ type: 'list', ordered: false })}
        />
        <ToolButton
          label={t('documents.editor.numberedList')}
          glyph={<span className="text-[11px]">1.</span>}
          pressed={isKind({ type: 'list', ordered: true })}
          onPress={() => setKind({ type: 'list', ordered: true })}
        />
        <ToolButton
          label={t('documents.editor.quote')}
          glyph={<span className="font-serif text-[15px] leading-none">&ldquo;</span>}
          pressed={isKind({ type: 'quote' })}
          onPress={() => setKind({ type: 'quote' })}
        />
        <ToolButton
          label={t('documents.editor.codeBlock')}
          glyph={<span className="font-mono text-[10px]">&lt;/&gt;</span>}
          pressed={kind?.type === 'code'}
          onPress={() => setKind({ type: 'code', lang: '' })}
        />
        <ToolButton
          label={t('documents.editor.table')}
          glyph={<span className="text-[11px]">&#9636;</span>}
          onPress={() => insertBlock({ type: 'table', align: [] })}
        />
        <ToolButton
          label={t('documents.editor.rule')}
          glyph={<span className="text-[13px] leading-none">&#9472;</span>}
          onPress={() => insertBlock({ type: 'hr' })}
        />
      </div>

      {caret && BLOCK_TOOLS.has(caret.kind.type) && (
        <div className="flex flex-wrap items-center gap-1 border-t border-border/40 p-1">
          <span className="px-1 text-[11px] uppercase tracking-wide text-muted">
            {caret.kind.type === 'table' ? t('documents.editor.tableTools') : t('documents.editor.blockTools')}
          </span>
          {(
            [
              ...(caret.kind.type === 'table'
                ? ([
                    ['tableRowAdd', tableActions.addRow],
                    ['tableRowRemove', tableActions.removeRow],
                    ['tableColumnAdd', tableActions.addColumn],
                    ['tableColumnRemove', tableActions.removeColumn],
                  ] as const)
                : []),
              ['tableTextAfter', () => paragraphAfter(caret.id)],
              [caret.kind.type === 'table' ? 'tableRemove' : 'blockRemove', () => deleteBlock(caret.id)],
            ] as readonly (readonly [string, () => void])[]
          ).map(([key, action]) => (
            <ToolButton
              key={key}
              label={t(`documents.editor.${key}`)}
              glyph={<span className="text-[12px]">{t(`documents.editor.${key}`)}</span>}
              onPress={action}
              wide
            />
          ))}
        </div>
      )}

      {linkDraft !== null && (
        <div className="flex items-center gap-2 border-t border-border/40 px-2 py-1.5">
          <input
            ref={linkInput}
            value={linkDraft}
            onChange={(e) => setLinkDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitLink();
              }
              if (e.key === 'Escape') setLinkDraft(null);
            }}
            placeholder={t('documents.editor.linkPlaceholder')}
            aria-label={t('documents.editor.linkPlaceholder')}
            className="min-w-0 flex-1 rounded border border-border bg-surface px-2 py-1 text-[13px]"
          />
          <button
            type="button"
            onClick={commitLink}
            className="rounded-md bg-gold px-2 py-1 text-[12px] font-semibold text-on-gold cursor-pointer hover:opacity-90"
          >
            {t('documents.editor.linkApply')}
          </button>
          <button
            type="button"
            onClick={() => setLinkDraft(null)}
            className="rounded-md border border-border px-2 py-1 text-[12px] cursor-pointer hover:bg-border/10"
          >
            {t('common.cancel')}
          </button>
        </div>
      )}
      </div>

      <PaperSheet
        role="group"
        ariaLabel={t('documents.editor.label')}
        innerClassName="min-h-[16rem]"
      >
        {pageTitle !== undefined && (
          <>
            {pageMeta && <div className={PAGE_META_CLASS}>{pageMeta}</div>}
            {onPageTitleChange ? (
              <h2 className={PAGE_TITLE_CLASS}>
              <span
                ref={titleRef}
                contentEditable
                suppressContentEditableWarning
                role="textbox"
                tabIndex={0}
                aria-multiline="false"
                aria-label={t('documents.editor.titleLabel')}
                data-placeholder={t('documents.editor.titlePlaceholder')}
                className="block outline-none"
                onInput={(e) => {
                  const el = e.currentTarget;
                  markEmpty(el);
                  onPageTitleChange((el.textContent ?? '').replace(/\s+/g, ' ').trim());
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const first = blocksRef.current!.find((b) => b.kind.type !== 'space');
                    const el = first ? hosts.current.get(first.id) : undefined;
                    if (el) placeCaret(el, 'start');
                  }
                }}
              />
              </h2>
            ) : (
              <h2 className={PAGE_TITLE_CLASS}>{pageTitle}</h2>
            )}
            <PageDivider />
          </>
        )}
        <div className="doc-body [overflow-wrap:anywhere]">
        {visible.map((b, i) => (
          <BlockView
            key={`${b.id}:${b.rev}`}
            id={b.id}
            rev={b.rev}
            kindKey={kindKeyOf(b.kind)}
            kind={b.kind}
            token={b.token}
            placeholder={i === 0 ? placeholder : undefined}
            selectRuleHint={t('documents.editor.selectRule')}
            handlers={handlers}
          />
        ))}
        </div>
      </PaperSheet>
    </div>
  );
}
