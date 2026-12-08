// Adds and removes rows and columns of a table in the document editor. The header row, the last body row
// and the last column are kept.

const cellsOf = (row: Element): HTMLElement[] =>
  Array.from(row.children).filter((c) => c.tagName === 'TH' || c.tagName === 'TD') as HTMLElement[];

export function rowsOf(table: HTMLElement): HTMLElement[] {
  return Array.from(table.querySelectorAll('tr')) as HTMLElement[];
}

export function columnCount(table: HTMLElement): number {
  const first = rowsOf(table)[0];
  return first ? cellsOf(first).length : 0;
}

export function cellAt(table: HTMLElement, node: Node | null): { row: number; column: number } | null {
  let cur: Node | null = node;
  while (cur && cur !== table) {
    if (cur.nodeType === 1 && (cur as HTMLElement).tagName.match(/^T[HD]$/)) {
      const cell = cur as HTMLElement;
      const row = cell.parentElement;
      if (!row) return null;
      const rowIndex = rowsOf(table).indexOf(row as HTMLElement);
      return rowIndex < 0 ? null : { row: rowIndex, column: cellsOf(row).indexOf(cell) };
    }
    cur = cur.parentNode;
  }
  return null;
}

export function addRow(table: HTMLElement, after?: number): HTMLElement | null {
  const rows = rowsOf(table);
  const columns = columnCount(table);
  if (!rows.length || !columns) return null;
  const doc = table.ownerDocument;
  const row = doc.createElement('tr');
  for (let c = 0; c < columns; c += 1) row.appendChild(doc.createElement('td'));

  const reference = rows[Math.min(Math.max(after ?? rows.length - 1, 1), rows.length - 1)];
  if (reference && reference !== rows[0]) {
    reference.parentElement!.insertBefore(row, reference.nextSibling);
  } else {
    const body = table.querySelector('tbody') ?? table;
    body.appendChild(row);
  }
  return row;
}

export function removeRow(table: HTMLElement, index: number): boolean {
  const rows = rowsOf(table);
  if (index <= 0 || index >= rows.length) return false;
  if (rows.length <= 2) return false;
  const row = rows[index]!;
  const parent = row.parentElement;
  row.remove();
  if (parent && parent !== table && !parent.children.length) parent.remove();
  return true;
}

export function addColumn(table: HTMLElement, after?: number): number {
  const rows = rowsOf(table);
  if (!rows.length) return -1;
  const doc = table.ownerDocument;
  const columns = columnCount(table);
  const at = Math.min(Math.max(after ?? columns - 1, 0), columns - 1);
  for (const row of rows) {
    const cells = cellsOf(row);
    const isHeader = row === rows[0];
    const cell = doc.createElement(isHeader ? 'th' : 'td');
    const reference = cells[at];
    if (reference) reference.parentElement!.insertBefore(cell, reference.nextSibling);
    else row.appendChild(cell);
  }
  return at + 1;
}

export function removeColumn(table: HTMLElement, index: number): boolean {
  const rows = rowsOf(table);
  if (!rows.length || columnCount(table) <= 1) return false;
  if (index < 0 || index >= columnCount(table)) return false;
  for (const row of rows) {
    const cell = cellsOf(row)[index];
    if (cell) cell.remove();
  }
  return true;
}
