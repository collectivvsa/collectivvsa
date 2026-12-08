// The document editor's model, on this device: a document is markdown split into blocks, and only the
// blocks the author edited are written again, so every other line stays exactly as it was.
import { marked, type Token, type Tokens } from 'marked';

const NBSP = /\u00a0/g;
const INVISIBLE = /[\u200b-\u200d\ufeff]/g;

export type BlockKind =
  | { type: 'paragraph' }
  | { type: 'heading'; depth: number }
  | { type: 'quote' }
  | { type: 'code'; lang: string }
  | { type: 'list'; ordered: boolean }
  | { type: 'table'; align: (('left' | 'center' | 'right') | null)[] }
  | { type: 'hr' }
  | { type: 'space' };

export type Block = {
  id: string;
  kind: BlockKind;
  token: Token;
  text: string;
};

let nextId = 0;
const newId = () => `b${nextId++}`;

function kindOf(token: Token): BlockKind {
  switch (token.type) {
    case 'heading':
      return { type: 'heading', depth: Math.min((token as Tokens.Heading).depth, 6) };
    case 'blockquote':
      return { type: 'quote' };
    case 'code':
      return { type: 'code', lang: (token as Tokens.Code).lang ?? '' };
    case 'list':
      return { type: 'list', ordered: Boolean((token as Tokens.List).ordered) };
    case 'table':
      return { type: 'table', align: (token as Tokens.Table).align ?? [] };
    case 'hr':
      return { type: 'hr' };
    case 'space':
      return { type: 'space' };
    default:
      return { type: 'paragraph' };
  }
}

export function parseBlocks(src: string): Block[] {
  return marked.lexer(src).map((token) => ({ id: newId(), kind: kindOf(token), token, text: token.raw }));
}

export function serializeBlocks(blocks: Block[]): string {
  return blocks.map((b) => b.text).join('');
}

export function applyEdit(block: Block, el: HTMLElement): Block {
  const body = blockToMarkdown(el, block.kind).replace(/\n+$/, '');
  const trailing = /\n*$/.exec(block.text)![0];
  return { ...block, text: body + trailing };
}

export function spaceBlock(): Block {
  return { id: newId(), kind: { type: 'space' }, token: { type: 'space', raw: '\n\n' } as Token, text: '\n\n' };
}

export function emptyParagraph(): Block {
  return {
    id: newId(),
    kind: { type: 'paragraph' },
    token: { type: 'paragraph', raw: '', text: '' } as unknown as Token,
    text: '',
  };
}

function safeHref(href: string): string | undefined {
  return /^\s*(https?:|mailto:)/i.test(href) ? href.trim() : undefined;
}

function escapeText(s: string): string {
  return s
    .replace(NBSP, ' ')
    .replace(INVISIBLE, '')
    .replace(/[\\`*_[\]~]/g, (c) => `\\${c}`);
}

function codeSpan(text: string): string {
  const longest = (text.match(/`+/g) ?? []).reduce((n, run) => Math.max(n, run.length), 0);
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function cssFormat(el: HTMLElement): { strong: boolean; em: boolean; del: boolean } {
  const s = el.style;
  const weight = s.fontWeight ?? '';
  const decoration = `${s.textDecorationLine ?? ''} ${s.textDecoration ?? ''}`;
  return {
    strong: weight === 'bold' || weight === 'bolder' || Number(weight) >= 600,
    em: s.fontStyle === 'italic',
    del: decoration.includes('line-through'),
  };
}

function wrap(inner: string, marks: string): string {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner)!;
  const core = m[2]!;
  return core ? `${m[1]}${marks}${core}${marks}${m[3]}` : inner;
}

const childrenOf = (el: HTMLElement, ...tags: string[]) =>
  Array.from(el.children).filter((c) => tags.includes(c.tagName)) as HTMLElement[];

function inlineMd(node: Node, insideCode: boolean): string {
  if (node.nodeType === 3) {
    const raw = node.textContent ?? '';
    return insideCode ? raw.replace(NBSP, ' ') : escapeText(raw);
  }
  if (node.nodeType !== 1) return '';
  const el = node as HTMLElement;
  const kids = () => Array.from(el.childNodes).map((n) => inlineMd(n, insideCode)).join('');
  switch (el.tagName) {
    case 'BR':
      return '  \n';
    case 'STRONG':
    case 'B':
      return wrap(kids(), '**');
    case 'EM':
    case 'I':
      return wrap(kids(), '*');
    case 'DEL':
    case 'S':
    case 'STRIKE':
      return wrap(kids(), '~~');
    case 'CODE':
    case 'KBD':
    case 'SAMP':
      return insideCode ? kids() : codeSpan((el.textContent ?? '').replace(NBSP, ' '));
    case 'A': {
      const href = safeHref(el.getAttribute('href') ?? '');
      const text = kids();
      return href ? `[${text || href}](${href})` : text;
    }
    case 'SPAN':
    case 'FONT': {
      const f = cssFormat(el);
      let out = kids();
      if (f.del) out = wrap(out, '~~');
      if (f.em) out = wrap(out, '*');
      if (f.strong) out = wrap(out, '**');
      return out;
    }
    default:
      return kids();
  }
}

function inlineOf(el: HTMLElement, insideCode = false): string {
  const out = Array.from(el.childNodes).map((n) => inlineMd(n, insideCode)).join('');
  return out.replace(/[ \t]+\n$/, '\n').replace(/\n$/, '');
}

function guardParagraphStart(s: string): string {
  return s.replace(/^(\s*)([#>+-]|\d+[.)])(\s)/, (_m, ws: string, tok: string, tail: string) => `${ws}\\${tok}${tail}`);
}

function prefixLines(s: string, prefix: string): string {
  return s
    .split('\n')
    .map((l) => (l.length ? `${prefix}${l}` : prefix.trimEnd()))
    .join('\n');
}

function listItemMd(li: HTMLElement, ordered: boolean, index: number): string {
  const nested = childrenOf(li, 'UL', 'OL')[0];
  const own = li.ownerDocument.createElement('div');
  for (const child of Array.from(li.childNodes)) {
    if (child !== nested) own.appendChild(child.cloneNode(true));
  }
  const marker = ordered ? `${index + 1}. ` : '- ';
  const body = prefixLines(inlineOf(own), ' '.repeat(marker.length)).trimStart();
  let out = `${marker}${body}\n`;
  if (nested) {
    const subOrdered = nested.tagName === 'OL';
    childrenOf(nested, 'LI').forEach((subLi, j) => {
      out += `${prefixLines(listItemMd(subLi, subOrdered, j).replace(/\n$/, ''), '  ')}\n`;
    });
  }
  return out;
}

const SEPARATOR: Record<string, string> = { left: ':---', center: ':---:', right: '---:' };

// An edited block is turned back into markdown from a fixed list of elements, keeping only the text of
// anything else. Only web and mail links are kept.
export function blockToMarkdown(el: HTMLElement, kind: BlockKind): string {
  switch (kind.type) {
    case 'heading': {
      const text = inlineOf(el).replace(/\n+/g, ' ').trim();
      return `${'#'.repeat(kind.depth)} ${text}\n`;
    }
    case 'quote':
      return `${prefixLines(inlineOf(el).trimEnd(), '> ')}\n`;
    case 'code': {
      const text = (el.textContent ?? '').replace(NBSP, ' ').replace(/\n$/, '');
      const longest = (text.match(/^`{3,}/gm) ?? []).reduce((n, run) => Math.max(n, run.length), 2);
      const fence = '`'.repeat(longest + 1);
      return `${fence}${kind.lang}\n${text}\n${fence}\n`;
    }
    case 'list': {
      const list = (childrenOf(el, 'UL', 'OL')[0] ?? el) as HTMLElement;
      const items = childrenOf(list, 'LI');
      return items.map((li, i) => listItemMd(li, kind.ordered, i)).join('') || '\n';
    }
    case 'table': {
      const rows = Array.from(el.querySelectorAll('tr'));
      if (!rows.length) return '\n';
      const cellsOf = (tr: Element) =>
        childrenOf(tr as HTMLElement, 'TH', 'TD').map((c) =>
          inlineOf(c).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim(),
        );
      const header = cellsOf(rows[0]!);
      const line = (cells: string[]) => `| ${cells.join(' | ')} |\n`;
      const headerCells = childrenOf(rows[0] as HTMLElement, 'TH', 'TD');
      const sep = header.map((_c, i) => SEPARATOR[headerCells[i]?.style.textAlign ?? ''] ?? '---');
      return line(header) + line(sep) + rows.slice(1).map((r) => line(cellsOf(r))).join('');
    }
    case 'hr':
      return '---\n';
    case 'space':
      return '\n';
    default: {
      const text = inlineOf(el).trimEnd();
      return text ? `${guardParagraphStart(text)}\n` : '\n';
    }
  }
}

export function inlineMarkdownOf(el: HTMLElement): string {
  return inlineOf(el).trim();
}

function itemLines(li: HTMLElement): string[] {
  const nested = childrenOf(li, 'UL', 'OL')[0];
  const own = li.ownerDocument.createElement('div');
  for (const child of Array.from(li.childNodes)) {
    if (child !== nested) own.appendChild(child.cloneNode(true));
  }
  const lines = inlineOf(own)
    .split('\n')
    .map((l) => l.trim());
  if (nested) for (const sub of childrenOf(nested, 'LI')) lines.push(...itemLines(sub));
  return lines;
}

export function blockLines(el: HTMLElement, kind: BlockKind): string[] {
  switch (kind.type) {
    case 'list': {
      const list = (childrenOf(el, 'UL', 'OL')[0] ?? el) as HTMLElement;
      return childrenOf(list, 'LI').flatMap((li) => itemLines(li));
    }
    case 'code':
      return (el.textContent ?? '').replace(NBSP, ' ').replace(/\n$/, '').split('\n');
    case 'table':
      return Array.from(el.querySelectorAll('tr')).map((tr) =>
        childrenOf(tr as HTMLElement, 'TH', 'TD')
          .map((c) => inlineOf(c).trim())
          .filter((c) => c.length)
          .join(' '),
      );
    default:
      return inlineOf(el)
        .split('\n')
        .map((l) => l.trim());
  }
}

function composeBlock(lines: string[], kind: BlockKind, plain: string): string {
  const filled = lines.filter((l) => l.length);
  const oneLine = filled.join(' ').replace(/\s+/g, ' ').trim();
  switch (kind.type) {
    case 'heading':
      return `${'#'.repeat(kind.depth)} ${oneLine}\n`;
    case 'quote':
      return `${prefixLines(filled.join('\n'), '> ')}\n`;
    case 'code': {
      const body = plain.replace(NBSP, ' ').replace(/\n$/, '');
      const longest = (body.match(/^`{3,}/gm) ?? []).reduce((n, run) => Math.max(n, run.length), 2);
      const fence = '`'.repeat(longest + 1);
      return `${fence}${kind.lang}\n${body}\n${fence}\n`;
    }
    case 'list':
      return (filled.length ? filled : ['']).map((l, i) => `${kind.ordered ? `${i + 1}. ` : '- '}${l}\n`).join('');
    case 'table':
      return `| ${oneLine} |  |\n| --- | --- |\n|  |  |\n`;
    case 'hr':
      return '---\n';
    default: {
      const body = filled.map(guardParagraphStart).join('  \n');
      return body.trim() ? `${body}\n` : '\n';
    }
  }
}

export function convertBlock(block: Block, el: HTMLElement, kind: BlockKind): Block {
  const text = composeBlock(blockLines(el, block.kind), kind, el.textContent ?? '');
  const trailing = /\n*$/.exec(block.text)![0];
  const token = marked.lexer(text)[0];
  return { ...block, kind, token: token ?? block.token, text: text.replace(/\n+$/, '') + trailing };
}

function tableAlign(el: HTMLElement): (('left' | 'center' | 'right') | null)[] {
  const first = el.querySelector('tr');
  return first ? childrenOf(first as HTMLElement, 'TH', 'TD').map(() => null) : [null];
}

function pastedKind(el: HTMLElement): BlockKind | null {
  const heading = /^H([1-6])$/.exec(el.tagName);
  if (heading) return { type: 'heading', depth: Number(heading[1]) };
  switch (el.tagName) {
    case 'P':
    case 'DIV':
    case 'SECTION':
    case 'ARTICLE':
    case 'MAIN':
      return { type: 'paragraph' };
    case 'UL':
      return { type: 'list', ordered: false };
    case 'OL':
      return { type: 'list', ordered: true };
    case 'BLOCKQUOTE':
      return { type: 'quote' };
    case 'PRE':
      return { type: 'code', lang: '' };
    case 'TABLE':
      return { type: 'table', align: tableAlign(el) };
    case 'HR':
      return { type: 'hr' };
    default:
      return null;
  }
}

// Pasted markup is turned into markdown blocks, and only its recognized structure is kept.
export function markdownFromDom(root: HTMLElement): string {
  const doc = root.ownerDocument;
  const out: string[] = [];
  let inlineRun: Node[] = [];

  const flushInline = () => {
    if (!inlineRun.length) return;
    const holder = doc.createElement('div');
    for (const n of inlineRun) holder.appendChild(n.cloneNode(true));
    const md = blockToMarkdown(holder, { type: 'paragraph' });
    if (md.trim()) out.push(md);
    inlineRun = [];
  };

  for (const node of Array.from(root.childNodes)) {
    const kind = node.nodeType === 1 ? pastedKind(node as HTMLElement) : null;
    if (!kind) {
      inlineRun.push(node);
      continue;
    }
    flushInline();
    const el = node as HTMLElement;
    if (kind.type === 'paragraph' && Array.from(el.children).some((c) => pastedKind(c as HTMLElement))) {
      const inner = markdownFromDom(el);
      if (inner.trim()) out.push(inner);
      continue;
    }
    const md = blockToMarkdown(el, kind);
    if (md.trim()) out.push(md);
  }
  flushInline();
  return out.join('\n');
}
