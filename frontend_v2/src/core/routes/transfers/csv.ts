import type { CsvColumn } from "../../lib/csv";

// The Pindah stok list's Ekspor CSV: every finished transfer matching the
// list's warehouse, period and search (all pages, newest first), one line per
// transfer. The old list's columns (no., from, to, lines, note, date; its
// "lines" count was always 0 because the list sent no lines) plus the total
// moved, what was moved and who recorded it: the export asks the server for
// the lines (ListTransfers with_lines).

export interface ExportTransferLine {
  productName: string;
  batchNumber: string;
  qty: number;
}

export interface ExportTransfer {
  transferNo: string;
  createdAt: bigint;
  fromWarehouseName: string;
  toWarehouseName: string;
  note: string;
  createdBy: string;
  requestNo: string;
  lines: readonly ExportTransferLine[];
}

export interface TransferCsvRow extends Record<string, unknown> {
  no: string;
  time: string;
  from: string;
  to: string;
  lines: number;
  qty: number;
  items: string;
  note: string;
  request: string;
  by: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

function stamp(sec: bigint): string {
  if (sec <= 0n) return "";
  const d = new Date(Number(sec) * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// itemsText: "Paracetamol (B1) × 10; Amoxicillin (A7) × 4".
export function itemsText(lines: readonly ExportTransferLine[]): string {
  return lines.map((l) => `${l.productName}${l.batchNumber ? ` (${l.batchNumber})` : ""} × ${l.qty}`).join("; ");
}

export function transferCsvRow(r: ExportTransfer, userName: (id: string) => string): TransferCsvRow {
  return {
    no: r.transferNo,
    time: stamp(r.createdAt),
    from: r.fromWarehouseName,
    to: r.toWarehouseName,
    lines: r.lines.length,
    qty: r.lines.reduce((sum, l) => sum + l.qty, 0),
    items: itemsText(r.lines),
    note: r.note,
    request: r.requestNo,
    by: r.createdBy ? userName(r.createdBy) : "",
  };
}

const ORDER: (keyof TransferCsvRow)[] = ["no", "time", "from", "to", "lines", "qty", "items", "note", "request", "by"];

export function transferCsvColumns(t: (k: string) => string): CsvColumn<TransferCsvRow>[] {
  return ORDER.map((key) => ({ key, header: t(`v2.transfers.csv.${String(key)}`), text: key === "no" || key === "request" }));
}

export function transfersCsvName(now = new Date()): string {
  return `pindah-stok-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
}
