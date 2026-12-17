// The CSV the "Export CSV" menu item downloads: the table on show (its
// visible columns, its rows in their order), with plain numbers so a
// spreadsheet can add them up.

export type Cell = string | number | null;

// csvCell quotes a cell when it holds a comma, a quote or a line break.
export function csvCell(c: Cell): string {
  const s = c === null ? '' : String(c);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// csvText is the whole file: a header line, then one line per row.
export function csvText(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// csvName is the file's name: "analitik-produk-2026-12-01-2026-12-14.csv".
export const csvName = (parts: readonly string[]) =>
  `${parts.map((p) => p.toLowerCase().replace(/[^a-z0-9-]+/g, '-')).join('-')}.csv`;

// downloadCsv saves the text as a file in the browser (with a byte order
// mark, so spreadsheet programs read it as UTF-8).
export function downloadCsv(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
