// Turns a drawn page into plain HTML: its headings, paragraphs, lists, tables and links, and nothing else.
const SKIP = new Set(['svg', 'style', 'script', 'template', 'img', 'picture', 'canvas', 'video', 'input', 'select', 'textarea', 'dialog']);
const TEXT_BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dt', 'figcaption', 'caption']);
const HOLDERS = new Set(['ul', 'ol', 'li', 'dl', 'dd', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'blockquote', 'section']);
const WRAPPERS = new Set(['div', 'main', 'article', 'aside', 'nav', 'header', 'footer', 'details', 'figure', 'form', 'fieldset']);
const SAME_TAG = new Set(['strong', 'b', 'em', 'i', 'code', 'sup', 'sub']);
const SENTENCES = 'p, li, td, th, dd, dt, h1, h2, h3, h4, h5, h6';

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tagOf = (el: Element) => el.tagName.toLowerCase();
const isBlock = (el: Element): boolean => {
  const tag = tagOf(el);
  return TEXT_BLOCKS.has(tag) || HOLDERS.has(tag) || WRAPPERS.has(tag) || tag === 'summary' || [...el.children].some(isBlock);
};

function left(el: Element): boolean {
  if (SKIP.has(tagOf(el)) || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden')) return true;
  if (tagOf(el) !== 'button') return false;
  const sentence = el.closest(SENTENCES);
  if (!sentence) return true;
  const rest = sentence.cloneNode(true) as Element;
  for (const button of rest.querySelectorAll('button')) button.remove();
  return !rest.textContent?.trim();
}

function inline(nodes: readonly Node[]): string {
  let out = '';
  let afterElement = false;
  for (const node of nodes) {
    if (node.nodeType === 3) {
      out += escaped(node.textContent ?? '');
      afterElement = false;
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    if (left(el)) continue;
    const tag = tagOf(el);
    if (tag === 'br') {
      out += ' ';
      continue;
    }
    const words = inline([...el.childNodes]);
    if (!words.trim()) {
      out += words;
      continue;
    }
    const alone = el.classList.contains('block');
    const around = (tagged: string) => `${/^\s/.test(words) ? ' ' : ''}${tagged}${/\s$/.test(words) ? ' ' : ''}`;
    if (afterElement || alone) out += ' ';
    if (tag === 'a') out += around(`<a href="${escaped(el.getAttribute('href') ?? '')}">${words.trim()}</a>`);
    else if (SAME_TAG.has(tag)) out += around(`<${tag}>${words.trim()}</${tag}>`);
    else out += words;
    if (alone || /^\d+$/.test(words.trim())) out += ' ';
    afterElement = true;
  }
  return out;
}

const tidy = (html: string) => html.replace(/\s+/g, ' ').trim();

function blocks(el: Element, paragraphs: boolean): string[] {
  const out: string[] = [];
  let run: Node[] = [];
  const flush = () => {
    const words = tidy(inline(run));
    if (words) out.push(paragraphs ? `<p>${words}</p>` : words);
    run = [];
  };
  for (const node of el.childNodes) {
    if (node.nodeType === 1 && isBlock(node as Element)) {
      flush();
      if (!left(node as Element)) out.push(...block(node as Element));
    } else run.push(node);
  }
  flush();
  return out;
}

function block(el: Element): string[] {
  const tag = tagOf(el);
  const id = el.id ? ` id="${escaped(el.id)}"` : '';
  if (TEXT_BLOCKS.has(tag)) {
    const words = tidy(inline([...el.childNodes]));
    return words ? [`<${tag}${id}>${words}</${tag}>`] : [];
  }
  if (HOLDERS.has(tag)) {
    const inside = blocks(el, tag === 'section' || [...el.children].some(isBlock));
    return inside.length ? [`<${tag}${id}>${inside.join(tag === 'section' ? '\n' : '')}</${tag}>`] : [];
  }
  return blocks(el, true);
}

export function plainHtml(el: Element): string {
  return blocks(el, true).join('\n');
}
