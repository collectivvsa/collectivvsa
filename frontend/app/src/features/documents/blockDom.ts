// Fills an editable block of the document editor with page elements built from the markdown's tokens, with
// no HTML string on the way. Only web and mail links are kept as links.
import { type Token, type Tokens } from 'marked';
import type { BlockKind } from './documentModel';

function safeHref(href: string): string | undefined {
  return /^\s*(https?:|mailto:)/i.test(href) ? href.trim() : undefined;
}

const HEADING_TAG: Record<number, string> = { 1: 'h1', 2: 'h2', 3: 'h3', 4: 'h4', 5: 'h5', 6: 'h6' };

export function hostTagFor(kind: BlockKind): string {
  switch (kind.type) {
    case 'heading':
      return HEADING_TAG[kind.depth] ?? 'h6';
    case 'quote':
      return 'blockquote';
    case 'code':
      return 'pre';
    case 'list':
      return kind.ordered ? 'ol' : 'ul';
    case 'table':
      return 'table';
    case 'hr':
      return 'div';
    default:
      return 'p';
  }
}

function el(doc: Document, tag: string, ...children: Node[]): HTMLElement {
  const node = doc.createElement(tag);
  for (const c of children) node.appendChild(c);
  return node;
}

function inlineNodes(tokens: Token[] | undefined, doc: Document): Node[] {
  if (!tokens) return [];
  const out: Node[] = [];
  for (const tok of tokens) {
    switch (tok.type) {
      case 'text': {
        const t = tok as Tokens.Text;
        if (t.tokens) out.push(...inlineNodes(t.tokens, doc));
        else out.push(doc.createTextNode(t.text));
        break;
      }
      case 'escape':
        out.push(doc.createTextNode((tok as Tokens.Escape).text));
        break;
      case 'strong':
        out.push(el(doc, 'strong', ...inlineNodes((tok as Tokens.Strong).tokens, doc)));
        break;
      case 'em':
        out.push(el(doc, 'em', ...inlineNodes((tok as Tokens.Em).tokens, doc)));
        break;
      case 'del':
        out.push(el(doc, 'del', ...inlineNodes((tok as Tokens.Del).tokens, doc)));
        break;
      case 'codespan':
        out.push(el(doc, 'code', doc.createTextNode((tok as Tokens.Codespan).text)));
        break;
      case 'br':
        out.push(doc.createElement('br'));
        break;
      case 'link': {
        const l = tok as Tokens.Link;
        const href = safeHref(l.href);
        const kids = inlineNodes(l.tokens, doc);
        if (!href) {
          out.push(...kids);
          break;
        }
        const a = el(doc, 'a', ...kids);
        a.setAttribute('href', href);
        out.push(a);
        break;
      }
      default:
        if ('text' in tok) out.push(doc.createTextNode((tok as { text: string }).text));
    }
  }
  return out;
}

function flattenedInline(tokens: Token[] | undefined, doc: Document): Node[] {
  if (!tokens) return [];
  const out: Node[] = [];
  for (const tok of tokens) {
    if (out.length) out.push(doc.createElement('br'));
    if (tok.type === 'paragraph') out.push(...inlineNodes((tok as Tokens.Paragraph).tokens, doc));
    else if (tok.type === 'text') out.push(...inlineNodes((tok as Tokens.Text).tokens ?? [tok], doc));
    else if ('text' in tok) out.push(doc.createTextNode((tok as { text: string }).text));
    else out.pop();
  }
  return out;
}

function listItemNodes(item: Tokens.ListItem, doc: Document): HTMLElement {
  const li = doc.createElement('li');
  for (const tok of item.tokens ?? []) {
    if (tok.type === 'list') {
      const sub = tok as Tokens.List;
      const subEl = doc.createElement(sub.ordered ? 'ol' : 'ul');
      for (const subItem of sub.items) subEl.appendChild(listItemNodes(subItem, doc));
      li.appendChild(subEl);
    } else if (tok.type === 'paragraph') {
      if (li.childNodes.length) li.appendChild(doc.createElement('br'));
      for (const n of inlineNodes((tok as Tokens.Paragraph).tokens, doc)) li.appendChild(n);
    } else if (tok.type === 'text') {
      for (const n of inlineNodes((tok as Tokens.Text).tokens ?? [tok], doc)) li.appendChild(n);
    } else if ('text' in tok) {
      li.appendChild(doc.createTextNode((tok as { text: string }).text));
    }
  }
  return li;
}

function tableNodes(tb: Tokens.Table, doc: Document): Node[] {
  const cell = (c: Tokens.TableCell, tag: 'th' | 'td', i: number) => {
    const node = el(doc, tag, ...inlineNodes(c.tokens, doc));
    const align = tb.align[i];
    if (align) node.style.textAlign = align;
    return node;
  };
  const head = el(doc, 'thead', el(doc, 'tr', ...tb.header.map((c, i) => cell(c, 'th', i))));
  const body = el(doc, 'tbody', ...tb.rows.map((r) => el(doc, 'tr', ...r.map((c, i) => cell(c, 'td', i)))));
  return [head, body];
}

export function blockChildren(token: Token, kind: BlockKind, doc: Document = document): Node[] {
  switch (kind.type) {
    case 'heading':
      return inlineNodes((token as Tokens.Heading).tokens, doc);
    case 'quote':
      return flattenedInline((token as Tokens.Blockquote).tokens, doc);
    case 'code':
      return [el(doc, 'code', doc.createTextNode((token as Tokens.Code).text ?? ''))];
    case 'list':
      return (token as Tokens.List).items.map((item) => listItemNodes(item, doc));
    case 'table':
      return tableNodes(token as Tokens.Table, doc);
    case 'hr':
      return [doc.createElement('hr')];
    default: {
      const p = token as Tokens.Paragraph;
      return p.tokens ? inlineNodes(p.tokens, doc) : [doc.createTextNode(p.text ?? '')];
    }
  }
}
