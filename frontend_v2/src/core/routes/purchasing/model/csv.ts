// The restock list's "Ekspor CSV": the orders shown (every page, up to the
// server cap), one row each. Pure; the page fetches and downloads.

export interface CsvOrder {
  poNo: string;
  createdAt: bigint; // unix
  supplier: string;
  warehouse: string;
  status: string;
  invoiceNo: string;
  dueAt: string;
  orderedTotal: bigint;
  paidAmount: bigint;
  outstanding: bigint;
}

function field(value: string | number): string {
  if (typeof value === "number") return String(value);
  const text = /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const day = (sec: bigint) => {
  if (!sec) return "";
  const d = new Date(Number(sec) * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export function ordersCsv(rows: readonly CsvOrder[], headers: readonly string[]): string {
  const lines = [headers.map(field).join(",")];
  for (const o of rows) {
    lines.push(
      [
        o.poNo,
        day(o.createdAt),
        o.supplier,
        o.warehouse,
        o.status,
        o.invoiceNo,
        o.dueAt,
        Number(o.orderedTotal),
        Number(o.paidAmount),
        Number(o.outstanding),
      ]
        .map(field)
        .join(","),
    );
  }
  return lines.join("\r\n");
}
