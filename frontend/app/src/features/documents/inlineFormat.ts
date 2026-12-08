// Bold, italic, strikethrough, inline code and links on the selected text of one block in the document
// editor. It works on the page only and sends nothing.

export type InlineMark = 'strong' | 'em' | 'del' | 'code';

const BLOCK_TAGS = new Set(['LI', 'TD', 'TH', 'TR', 'P', 'DIV', 'PRE', 'THEAD', 'TBODY']);

function selectionOf(host: HTMLElement): { sel: Selection; range: Range } | null {
  const win = host.ownerDocument.defaultView;
  const sel = win?.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!host.contains(range.commonAncestorContainer)) return null;
  return { sel, range };
}

function closest(node: Node | null, tags: string[], host: HTMLElement): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur !== host) {
    if (cur.nodeType === 1 && tags.includes((cur as HTMLElement).tagName)) return cur as HTMLElement;
    cur = cur.parentNode;
  }
  return null;
}

const TAGS_FOR: Record<InlineMark, string[]> = {
  strong: ['STRONG', 'B'],
  em: ['EM', 'I'],
  del: ['DEL', 'S', 'STRIKE'],
  code: ['CODE'],
};

function markedThroughout(range: Range, tags: string[], host: HTMLElement): boolean {
  const walker = host.ownerDocument.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  const covered: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (range.intersectsNode(node) && node.textContent?.trim()) covered.push(node);
  }
  if (!covered.length) return closest(range.startContainer, tags, host) !== null;
  return covered.every((n) => closest(n, tags, host) !== null);
}

export function isMarkActive(mark: InlineMark, host: HTMLElement): boolean {
  const found = selectionOf(host);
  if (!found) return false;
  return markedThroughout(found.range, TAGS_FOR[mark], host);
}

export function isLinkActive(host: HTMLElement): boolean {
  const found = selectionOf(host);
  return found ? closest(found.range.startContainer, ['A'], host) !== null : false;
}

function stripTags(root: Node, tags: string[]): void {
  const doc = root.ownerDocument ?? document;
  for (const child of Array.from(root.childNodes)) {
    stripTags(child, tags);
    if (child.nodeType === 1 && tags.includes((child as HTMLElement).tagName)) {
      const frag = doc.createDocumentFragment();
      while (child.firstChild) frag.appendChild(child.firstChild);
      child.parentNode?.replaceChild(frag, child);
    }
  }
}

function wrapFragment(frag: DocumentFragment | HTMLElement, tag: string, doc: Document): void {
  const blocks = Array.from(frag.childNodes).filter((n) => n.nodeType === 1 && BLOCK_TAGS.has((n as HTMLElement).tagName));
  if (blocks.length) {
    for (const b of blocks) wrapFragment(b as HTMLElement, tag, doc);
    return;
  }
  if (!frag.childNodes.length) return;
  const wrapper = doc.createElement(tag);
  while (frag.firstChild) wrapper.appendChild(frag.firstChild);
  frag.appendChild(wrapper);
}

function reselect(sel: Selection, nodes: Node[]): void {
  const live = nodes.filter((n) => n.parentNode);
  if (!live.length) return;
  nodes = live;
  const range = nodes[0]!.ownerDocument!.createRange();
  range.setStartBefore(nodes[0]!);
  range.setEndAfter(nodes[nodes.length - 1]!);
  sel.removeAllRanges();
  sel.addRange(range);
}

function blocksIn(range: Range, host: HTMLElement): HTMLElement[] {
  const hit = (Array.from(host.querySelectorAll('li, td, th')) as HTMLElement[]).filter((e) => range.intersectsNode(e));
  return hit.filter((e) => !hit.some((other) => other !== e && e.contains(other)));
}

export function clipTo(range: Range, block: HTMLElement, doc: Document): Range {
  const sub = doc.createRange();
  sub.selectNodeContents(block);
  if (block.contains(range.startContainer)) sub.setStart(range.startContainer, range.startOffset);
  if (block.contains(range.endContainer)) sub.setEnd(range.endContainer, range.endOffset);
  return sub;
}

function splitOutOfMark(mark: HTMLElement, range: Range, doc: Document): Node[] {
  const parent = mark.parentNode;
  if (!parent) return [];

  const tail = doc.createRange();
  tail.selectNodeContents(mark);
  tail.setStart(range.endContainer, range.endOffset);
  const tailFrag = tail.extractContents();

  const head = doc.createRange();
  head.selectNodeContents(mark);
  head.setEnd(range.startContainer, range.startOffset);
  const headFrag = head.extractContents();

  const reMark = (frag: DocumentFragment, before: Node | null) => {
    if (!frag.childNodes.length) return;
    const clone = mark.cloneNode(false) as HTMLElement;
    clone.appendChild(frag);
    parent.insertBefore(clone, before);
  };
  reMark(headFrag, mark);
  reMark(tailFrag, mark.nextSibling);

  const inner = Array.from(mark.childNodes);
  const frag = doc.createDocumentFragment();
  while (mark.firstChild) frag.appendChild(mark.firstChild);
  parent.replaceChild(frag, mark);
  return inner;
}

export function toggleMark(mark: InlineMark, host: HTMLElement): boolean {
  const found = selectionOf(host);
  if (!found || found.range.collapsed) return false;
  const { sel, range } = found;
  const doc = host.ownerDocument;
  const blocks = blocksIn(range, host);
  const ranges = blocks.length > 1 ? blocks.map((b) => clipTo(range, b, doc)) : [range];
  const active = ranges.every((r) => markedThroughout(r, TAGS_FOR[mark], host));

  const inserted: Node[] = [];
  for (const r of [...ranges].reverse()) {
    const enclosing = closest(r.startContainer, TAGS_FOR[mark], host);
    if (active && enclosing && enclosing.contains(r.endContainer)) {
      inserted.unshift(...splitOutOfMark(enclosing, r, doc));
      continue;
    }
    const frag = r.extractContents();
    if (active) stripTags(frag, TAGS_FOR[mark]);
    else wrapFragment(frag, mark, doc);
    const nodes = Array.from(frag.childNodes);
    r.insertNode(frag);
    inserted.unshift(...nodes);
  }
  reselect(sel, inserted);
  return true;
}

export function applyLink(href: string, host: HTMLElement): boolean {
  const found = selectionOf(host);
  if (!found) return false;
  const { sel, range } = found;
  const doc = host.ownerDocument;
  const existing = closest(range.startContainer, ['A'], host);
  if (existing) {
    existing.setAttribute('href', href);
    return true;
  }
  const a = doc.createElement('a');
  a.setAttribute('href', href);
  if (range.collapsed) a.appendChild(doc.createTextNode(href));
  else a.appendChild(range.extractContents());
  if (!a.textContent) a.appendChild(doc.createTextNode(href));
  range.insertNode(a);
  reselect(sel, [a]);
  return true;
}

export function removeLink(host: HTMLElement): boolean {
  const found = selectionOf(host);
  if (!found) return false;
  const a = closest(found.range.startContainer, ['A'], host);
  if (!a) return false;
  const doc = host.ownerDocument;
  const frag = doc.createDocumentFragment();
  while (a.firstChild) frag.appendChild(a.firstChild);
  a.parentNode?.replaceChild(frag, a);
  host.normalize();
  return true;
}

export function selectedText(host: HTMLElement): string {
  const found = selectionOf(host);
  return found ? found.range.toString() : '';
}
