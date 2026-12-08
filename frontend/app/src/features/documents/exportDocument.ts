// Prints a document from this device: its title and body are written into a new window for the browser's
// print dialog, which can also save a PDF. Nothing is sent.
import { writeAndPrint } from '../../lib/printWindow';
import { markdownToHtml } from './markdown';

const PRINT_STYLES = `
  body { font-family: Georgia, 'Times New Roman', serif; color: #16140f; margin: 2.5rem; line-height: 1.5; max-width: 46rem; }
  /* Serif headings, matching the page on screen and the .docx. They were Arial, which made the same
     document arrive in three different faces depending on how you exported it. */
  h1, h2, h3, h4 { font-family: Georgia, 'Times New Roman', serif; line-height: 1.25; }
  h1 { font-size: 1.7rem; } h2 { font-size: 1.35rem; } h3 { font-size: 1.1rem; }
  /* The DOCUMENT's title, not a heading inside it: centred with room beneath, as the page shows it.
     Scoped to the class because a bare h1 rule would also centre every heading in the body.
     NOTE: no backticks in these comments. PRINT_STYLES is a template literal, so one ends the string. */
  h1.doc-title { text-align: center; font-size: 2rem; margin: 0 0 1.75rem; }
  code { font-family: Consolas, monospace; background: #f0eee6; padding: 0 3px; border-radius: 3px; }
  pre { background: #f0eee6; padding: 10px; overflow-x: auto; border-radius: 4px; }
  /* No left rule: the quotation marks say it, and two cues for one thing is one too many. */
  blockquote { margin-left: 0; padding-left: 14px; color: #555; font-style: italic; }
  /* The quotation marks, same as the page draws them (index.css says why they are pseudo-elements). Here
     a quote is always blockquote > p, since this HTML comes from markdownToHtml. The doubled backslash
     is for the template literal, so the CSS receives one. */
  blockquote.doc-quote > p:first-child::before { content: '\\201C'; }
  blockquote.doc-quote > p:last-child::after { content: '\\201D'; }
  a { color: #0a7d64; }
  table { border-collapse: collapse; width: 100%; margin: 0.9rem 0; font-size: 0.95em; }
  th, td { border: 1px solid #999; padding: 5px 8px; vertical-align: top; }
  th { background: #f0eee6; }
`;

function escHtml(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);
}

export function printDocument(title: string, markdown: string, closeLabel: string): void {
  const win = window.open('');
  if (!win) return;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title><style>${PRINT_STYLES}</style></head><body><h1 class="doc-title">${escHtml(title)}</h1>${markdownToHtml(markdown)}</body></html>`;
  writeAndPrint(win, html, closeLabel);
}
