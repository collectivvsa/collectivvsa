// Prints a page from a popup the app opens, such as the flyer, the check-in sheet or the union packet. The
// print call and a close button are added from the app, so no script is written into the popup.
const CLOSE_ID = 'cva-print-close';

function addCloseControl(win: Window, label: string): void {
  const doc = win.document;
  if (!doc.body || doc.getElementById(CLOSE_ID)) return;

  const style = doc.createElement('style');
  style.textContent = `
    #${CLOSE_ID}{position:fixed;top:12px;right:12px;z-index:2147483647;
      font:600 15px system-ui,-apple-system,'Segoe UI',sans-serif;padding:10px 16px;
      background:#14181C;color:#ffffff;border:2px solid #14181C;border-radius:8px;
      cursor:pointer;box-shadow:3px 3px 0 rgba(0,0,0,0.35);}
    @media print{#${CLOSE_ID}{display:none !important;}}
  `;
  doc.head.appendChild(style);

  const button = doc.createElement('button');
  button.type = 'button';
  button.id = CLOSE_ID;
  button.textContent = label;
  button.addEventListener('click', () => win.close());
  doc.body.appendChild(button);
}

export function writeAndPrint(win: Window, html: string, closeLabel: string): void {
  win.document.write(html);
  win.document.close();
  addCloseControl(win, closeLabel);
  const triggerPrint = () => {
    win.focus();
    win.print();
  };
  if (win.document.readyState === 'complete') {
    triggerPrint();
  } else {
    win.addEventListener('load', triggerPrint, { once: true });
  }
}
