// Minimal CSV read/write for the product import, ported from the old
// frontend's lib/csv.ts (parseCsv + the template download). Candidate for a
// shared lib: list exports in other v2 screens need the writer too.

function escape(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// A `text` column (SKU, codes) is written as an Excel/Sheets text formula
// (`="007"`) so a spreadsheet keeps it literal; parseCsv unwraps it again.
export interface CsvColumn<T> {
  key: keyof T;
  header: string;
  text?: boolean;
}

function cell<T extends Record<string, unknown>>(row: T, col: CsvColumn<T>): string {
  const raw = row[col.key];
  if (col.text && raw !== null && raw !== undefined && String(raw) !== "") {
    return escape(`="${String(raw).replace(/"/g, '""')}"`);
  }
  return escape(raw);
}

export function downloadCsv<T extends Record<string, unknown>>(filename: string, rows: T[], columns: CsvColumn<T>[]) {
  const header = columns.map((c) => escape(c.header)).join(",");
  const body = rows.map((row) => columns.map((c) => cell(row, c)).join(",")).join("\n");
  const blob = new Blob(["\ufeff" + `${header}\n${body}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function unguardCell(s: string): string {
  const m = /^="((?:[^"]|"")*)"$/.exec(s);
  return m ? m[1].replace(/""/g, '"') : s;
}

// parseCsv: header names (trimmed, lower case) + rows keyed by them. Quoted
// fields with commas, newlines and "" escapes; CRLF or LF; a BOM is dropped.
export function parseCsv(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const records = parseRecords(text);
  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0].map((h) => h.trim().toLowerCase());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < records.length; i++) {
    const cells = records[i];
    if (cells.length === 1 && cells[0].trim() === "") continue;
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = unguardCell((cells[idx] ?? "").trim());
    });
    rows.push(row);
  }
  return { headers, rows };
}

function parseRecords(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      records.push(row);
      field = "";
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  return records;
}
