import { type SheetRow, type StatementModel, type StatementSheet, statementSheet } from "@wargasipil/san-ui-kit";

import type { CalkNote } from "./models/calk";

// The "Excel" export of a statement: the kit's statementSheet rows written as
// a CSV file (no spreadsheet library in the app). Each cell is its value
// (amounts as plain signed numbers, change as a ratio); the kit's formulas
// are left out, so the file opens in Excel with the same numbers as the
// screen. A UTF-8 BOM makes Excel read the Indonesian texts right.

function field(value: string | number | null): string {
  if (value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  // A text that starts like a formula (an account named "=..." ) stays text.
  const text = /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// csvOf indents a label by its depth (two spaces a step), like the screen.
export function csvOf(sheet: StatementSheet): string {
  return sheet.rows
    .map((row) =>
      row.cells
        .map((cell, i) => field(i === 0 && typeof cell.value === "string" ? "  ".repeat(row.depth) + cell.value : cell.value))
        .join(","),
    )
    .join("\r\n");
}

// What the top and the bottom of every exported statement say.
export interface SheetTexts {
  company: string;
  title: string;
  // period is the period line ("Untuk bulan Desember 2026"); inRupiah the
  // unit ("dalam Rupiah"): the sheet joins them like the screen does.
  period: string;
  inRupiah: string;
  labelHeading: string;
  changeHeading: string;
  checkLabel: string;
  // footer: the lines under the statement (the SAK EMKM / accountant line
  // first, then the page's notes).
  footer: readonly string[];
}

const text = (kind: SheetRow["kind"], value: string, depth = 0): SheetRow => ({ kind, depth, cells: [{ value }] });
const blank = (): SheetRow => ({ kind: "blank", depth: 0, cells: [] });

// withFooter adds a blank row and the footer lines under a sheet.
function withFooter(sheet: StatementSheet, footer: readonly string[]): StatementSheet {
  if (footer.length === 0) return sheet;
  return { ...sheet, rows: [...sheet.rows, blank(), ...footer.map((f) => text("heading", f))] };
}

// sheetOf is a statement's Excel rows: the kit's statementSheet (shop, title,
// "period · dalam Rupiah", the column headings, the rows, the check line)
// with the footer lines under it.
export function sheetOf(model: StatementModel, s: SheetTexts): StatementSheet {
  const sheet = statementSheet(model, {
    company: s.company,
    title: s.title,
    period: `${s.period} · ${s.inRupiah}`,
    labelHeading: s.labelHeading,
    changeHeading: s.changeHeading,
    checkLabel: s.checkLabel,
  });
  return withFooter(sheet, s.footer);
}

// calkSheet is the CaLK's Excel rows: the same heading, then each note (its
// number and title, its text, its rows and total), then the footer.
export function calkSheet(notes: readonly CalkNote[], s: Omit<SheetTexts, "changeHeading" | "checkLabel">): StatementSheet {
  const rows: SheetRow[] = [text("heading", s.company), text("heading", s.title), text("heading", `${s.period} · ${s.inRupiah}`), blank()];
  let columns = 2;
  for (const n of notes) {
    rows.push(text("section", `${n.n}. ${n.title}`));
    for (const p of n.paragraphs) rows.push(text("heading", p, 1));
    if (n.columns) rows.push({ kind: "columns", depth: 1, cells: [{ value: s.labelHeading }, ...n.columns.map((c) => ({ value: c }))] });
    for (const r of n.rows) {
      rows.push({ kind: "line", depth: 1, cells: [{ value: r.label }, ...r.values.map((v) => ({ value: v, format: "amount" as const }))] });
      columns = Math.max(columns, 1 + r.values.length);
    }
    if (n.total) rows.push({ kind: "total", depth: 1, cells: [{ value: n.total.label }, ...n.total.values.map((v) => ({ value: v, format: "amount" as const }))] });
    rows.push(blank());
  }
  return withFooter({ rows, columns, amountFormat: "#,##0;(#,##0)", percentFormat: "0.0%" }, s.footer);
}

export function downloadCsv(name: string, text: string): void {
  const blob = new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
