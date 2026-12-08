// Draws a document's markdown on this device from marked's tokens, never from raw HTML. Only web and mail
// links are kept as links, and on screen they open in a new tab with no referrer.
import { Fragment, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { marked, type Token, type Tokens } from 'marked';

function safeHref(href: string): string | undefined {
  return /^\s*(https?:|mailto:)/i.test(href) ? href.trim() : undefined;
}

const HEADING_TAG: Record<number, 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'> = { 1: 'h1', 2: 'h2', 3: 'h3', 4: 'h4', 5: 'h5', 6: 'h6' };
const ALIGN_CLASS: Record<string, string> = { left: 'text-left', center: 'text-center', right: 'text-right' };
const HEADING_CLASS: Record<number, string> = {
  1: 'text-2xl font-serif font-bold mt-5 mb-2',
  2: 'text-xl font-serif font-bold mt-5 mb-2',
  3: 'text-lg font-serif font-bold mt-4 mb-1.5',
};

export type TextDecorator = (text: string, start: number, end: number, key: string) => ReactNode;
export type BlockOverride = { start: number; end: number; node: ReactNode };
type Cursor =
  | { src: string; pos: number; decorate: TextDecorator; blocks?: BlockOverride[]; drawn?: Set<BlockOverride> }
  | undefined;

function locate(tok: Token, ctx: Cursor): { start: number; end: number } {
  if (!ctx) return { start: 0, end: 0 };
  const raw = (tok as { raw?: string }).raw ?? '';
  const found = raw ? ctx.src.indexOf(raw, ctx.pos) : -1;
  const start = found >= 0 ? found : ctx.pos;
  ctx.pos = start;
  return { start, end: start + raw.length };
}

function leaf(text: string, range: { start: number; end: number }, key: string, ctx: Cursor): ReactNode {
  if (!ctx) return text;
  ctx.pos = Math.max(ctx.pos, range.end);
  return <Fragment key={key}>{ctx.decorate(text, range.start, range.end, key)}</Fragment>;
}

function renderInline(tokens: Token[] | undefined, kp: string, ctx?: Cursor): ReactNode[] {
  if (!tokens) return [];
  return tokens.map((tok, i) => {
    const key = `${kp}-${i}`;
    const range = locate(tok, ctx);
    switch (tok.type) {
      case 'text': {
        const t = tok as Tokens.Text;
        return t.tokens ? <Fragment key={key}>{renderInline(t.tokens, key, ctx)}</Fragment> : leaf(t.text, range, key, ctx);
      }
      case 'escape':
        return leaf((tok as Tokens.Escape).text, range, key, ctx);
      case 'strong':
        return <strong key={key}>{renderInline((tok as Tokens.Strong).tokens, key, ctx)}</strong>;
      case 'em':
        return <em key={key}>{renderInline((tok as Tokens.Em).tokens, key, ctx)}</em>;
      case 'del':
        return <del key={key}>{renderInline((tok as Tokens.Del).tokens, key, ctx)}</del>;
      case 'codespan':
        return (
          <code key={key} className="bg-surface border border-border rounded px-1 py-0.5 text-[0.9em]">
            {leaf((tok as Tokens.Codespan).text, range, key, ctx)}
          </code>
        );
      case 'br':
        return <br key={key} />;
      case 'link': {
        const l = tok as Tokens.Link;
        const href = safeHref(l.href);
        const kids = renderInline(l.tokens, key, ctx);
        return href ? (
          <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="text-teal underline break-words">
            {kids}
          </a>
        ) : (
          <Fragment key={key}>{kids}</Fragment>
        );
      }
      default:
        return 'text' in tok ? leaf((tok as { text: string }).text, range, key, ctx) : null;
    }
  });
}

function renderBlocks(tokens: Token[], kp: string, ctx?: Cursor): ReactNode[] {
  return tokens.map((tok, i) => {
    const key = `${kp}-${i}`;
    if (ctx?.blocks?.length) {
      const range = locate(tok, ctx);
      const override = ctx.blocks.find((b) => range.start >= b.start && range.start < b.end);
      if (override) {
        ctx.pos = Math.max(ctx.pos, Math.min(range.end, override.end));
        if (ctx.drawn?.has(override)) return null;
        ctx.drawn?.add(override);
        return <Fragment key={key}>{override.node}</Fragment>;
      }
    }
    switch (tok.type) {
      case 'heading': {
        const h = tok as Tokens.Heading;
        const Tag = HEADING_TAG[Math.min(h.depth, 6)] ?? 'h6';
        return (
          <Tag key={key} className={HEADING_CLASS[h.depth] ?? 'font-display font-bold mt-2 mb-1'}>
            {renderInline(h.tokens, key, ctx)}
          </Tag>
        );
      }
      case 'paragraph':
        return (
          <p key={key} className="mb-2 leading-relaxed">
            {renderInline((tok as Tokens.Paragraph).tokens, key, ctx)}
          </p>
        );
      case 'list': {
        const l = tok as Tokens.List;
        const items = l.items.map((it, j) => <li key={`${key}-${j}`}>{renderBlocks(it.tokens, `${key}-${j}`, ctx)}</li>);
        return l.ordered ? (
          <ol key={key} className="list-decimal pl-6 mb-2 space-y-0.5">
            {items}
          </ol>
        ) : (
          <ul key={key} className="list-disc pl-6 mb-2 space-y-0.5">
            {items}
          </ul>
        );
      }
      case 'blockquote':
        return (
          <blockquote key={key} className="doc-quote pl-3 italic text-muted my-2">
            {renderBlocks((tok as Tokens.Blockquote).tokens, key, ctx)}
          </blockquote>
        );
      case 'code':
        return (
          <pre key={key} className="bg-surface border border-border rounded p-2 my-2 overflow-x-auto text-[0.85em]">
            <code>{(tok as Tokens.Code).text}</code>
          </pre>
        );
      case 'table': {
        const tb = tok as Tokens.Table;
        const cellClass = (i: number) => `border border-border px-2 py-1 align-top ${ALIGN_CLASS[tb.align[i] ?? ''] ?? 'text-left'}`;
        return (
          <div key={key} className="my-2 overflow-x-auto">
            <table className="w-full table-fixed border-collapse text-[0.95em]">
              <thead>
                <tr>
                  {tb.header.map((cell, i) => (
                    <th key={`${key}-h${i}`} className={`${cellClass(i)} bg-surface font-semibold`}>
                      {renderInline(cell.tokens, `${key}-h${i}`, ctx)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tb.rows.map((row, r) => (
                  <tr key={`${key}-r${r}`}>
                    {row.map((cell, i) => (
                      <td key={`${key}-r${r}c${i}`} className={cellClass(i)}>
                        {renderInline(cell.tokens, `${key}-r${r}c${i}`, ctx)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      case 'hr':
        return <hr key={key} className="my-3 border-border" />;
      case 'space':
        return null;
      case 'text': {
        const t = tok as Tokens.Text;
        return <Fragment key={key}>{t.tokens ? renderInline(t.tokens, key, ctx) : t.text}</Fragment>;
      }
      default:
        return 'text' in tok ? <p key={key}>{(tok as { text: string }).text}</p> : null;
    }
  });
}

export function renderMarkdown(src: string): ReactNode {
  return <div className="[overflow-wrap:anywhere]">{renderBlocks(marked.lexer(src), 'md')}</div>;
}

export function renderMarkdownDecorated(src: string, decorate: TextDecorator, blocks?: BlockOverride[]): ReactNode {
  const ctx: Cursor = { src, pos: 0, decorate, blocks, drawn: new Set() };
  return <div className="[overflow-wrap:anywhere]">{renderBlocks(marked.lexer(src), 'md', ctx)}</div>;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function inlineHtml(tokens: Token[] | undefined): string {
  if (!tokens) return '';
  return tokens
    .map((tok) => {
      switch (tok.type) {
        case 'text': {
          const t = tok as Tokens.Text;
          return t.tokens ? inlineHtml(t.tokens) : esc(t.text);
        }
        case 'escape':
          return esc((tok as Tokens.Escape).text);
        case 'strong':
          return `<strong>${inlineHtml((tok as Tokens.Strong).tokens)}</strong>`;
        case 'em':
          return `<em>${inlineHtml((tok as Tokens.Em).tokens)}</em>`;
        case 'del':
          return `<del>${inlineHtml((tok as Tokens.Del).tokens)}</del>`;
        case 'codespan':
          return `<code>${esc((tok as Tokens.Codespan).text)}</code>`;
        case 'br':
          return '<br/>';
        case 'link': {
          const l = tok as Tokens.Link;
          const href = safeHref(l.href);
          const kids = inlineHtml(l.tokens);
          return href ? `<a href="${esc(href)}">${kids}</a>` : kids;
        }
        default:
          return 'text' in tok ? esc((tok as { text: string }).text) : '';
      }
    })
    .join('');
}

function blockHtml(tokens: Token[]): string {
  return tokens
    .map((tok) => {
      switch (tok.type) {
        case 'heading': {
          const h = tok as Tokens.Heading;
          const d = Math.min(h.depth, 6);
          return `<h${d}>${inlineHtml(h.tokens)}</h${d}>`;
        }
        case 'paragraph':
          return `<p>${inlineHtml((tok as Tokens.Paragraph).tokens)}</p>`;
        case 'list': {
          const l = tok as Tokens.List;
          const tag = l.ordered ? 'ol' : 'ul';
          return `<${tag}>${l.items.map((it) => `<li>${blockHtml(it.tokens)}</li>`).join('')}</${tag}>`;
        }
        case 'blockquote':
          return `<blockquote class="doc-quote">${blockHtml((tok as Tokens.Blockquote).tokens)}</blockquote>`;
        case 'code':
          return `<pre><code>${esc((tok as Tokens.Code).text)}</code></pre>`;
        case 'table': {
          const tb = tok as Tokens.Table;
          const cell = (c: Tokens.TableCell, tag: 'th' | 'td', i: number) => {
            const a = tb.align[i];
            return `<${tag}${a ? ` style="text-align:${a}"` : ''}>${inlineHtml(c.tokens)}</${tag}>`;
          };
          const head = `<tr>${tb.header.map((c, i) => cell(c, 'th', i)).join('')}</tr>`;
          const body = tb.rows.map((r) => `<tr>${r.map((c, i) => cell(c, 'td', i)).join('')}</tr>`).join('');
          return `<table><thead>${head}</thead><tbody>${body}</tbody></table>`;
        }
        case 'hr':
          return '<hr/>';
        case 'space':
          return '';
        case 'text': {
          const t = tok as Tokens.Text;
          return t.tokens ? inlineHtml(t.tokens) : esc(t.text);
        }
        default:
          return 'text' in tok ? `<p>${esc((tok as { text: string }).text)}</p>` : '';
      }
    })
    .join('');
}

// The print view's HTML is built from the same tokens, with every piece of text escaped.
export function markdownToHtml(src: string): string {
  return blockHtml(marked.lexer(src));
}

const CONFLICT_START = /^<{7}/;
const CONFLICT_SEP = /^={7}/;
const CONFLICT_END = /^>{7}/;

export function hasConflictMarkers(src: string): boolean {
  return src.split('\n').some((l) => CONFLICT_START.test(l) || CONFLICT_SEP.test(l) || CONFLICT_END.test(l));
}

function ConflictBlock({ current, proposed }: { current: string; proposed: string }) {
  const { t } = useTranslation();
  return (
    <div className="my-2 rounded-md border-2 border-red/50 overflow-hidden">
      <div className="bg-red/10 px-2 py-1 text-[11px] font-semibold text-red">{t('documents.conflictBlockTitle')}</div>
      <div className="grid sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border">
        <div className="p-2">
          <div className="text-[10px] uppercase tracking-wide text-muted mb-1">{t('documents.conflictCurrentLabel')}</div>
          {renderMarkdown(current)}
        </div>
        <div className="p-2">
          <div className="text-[10px] uppercase tracking-wide text-muted mb-1">{t('documents.conflictProposedLabel')}</div>
          {renderMarkdown(proposed)}
        </div>
      </div>
    </div>
  );
}

export type DocSegment =
  | { kind: 'text'; text: string }
  | { kind: 'conflict'; current: string; proposed: string };

export function splitConflicts(src: string): DocSegment[] {
  const lines = src.split('\n');
  const segments: DocSegment[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (buf.length) segments.push({ kind: 'text', text: buf.join('\n') });
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    if (!CONFLICT_START.test(lines[i]!)) {
      buf.push(lines[i]!);
      continue;
    }
    flush();
    const current: string[] = [];
    const proposed: string[] = [];
    i++;
    while (i < lines.length && !CONFLICT_SEP.test(lines[i]!)) current.push(lines[i++]!);
    i++;
    while (i < lines.length && !CONFLICT_END.test(lines[i]!)) proposed.push(lines[i++]!);
    segments.push({ kind: 'conflict', current: current.join('\n'), proposed: proposed.join('\n') });
  }
  flush();
  return segments;
}

export function renderMarkdownWithConflicts(src: string): ReactNode {
  if (!hasConflictMarkers(src)) return renderMarkdown(src);
  return (
    <>
      {splitConflicts(src).map((seg, i) =>
        seg.kind === 'text' ? (
          <Fragment key={`n-${i}`}>{renderMarkdown(seg.text)}</Fragment>
        ) : (
          <ConflictBlock key={`c-${i}`} current={seg.current} proposed={seg.proposed} />
        ),
      )}
    </>
  );
}
