import type { ImportRow } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import { type ImportStockResponse, ImportStockStatus } from "@gen/inventory_iface/v1/batch_pb";

import type { StockRow } from "./parse";

// The stock import's "Periksa" rows: the file's own checks, then the server's
// verdict on the rest (ImportStock dry_run). A lot that is already there (same
// SKU and batch number) is skipped, never doubled: it shows as a wrong row
// with that reason, so the count on the import button is what will be added.

// stockReason: the server's words for a refused row, in the shop's language.
export function stockReason(message: string, t: TFunction, fallback: (m: string) => string): string {
  if (/product not found/i.test(message)) return t("v2.stock.imp.errNoProduct");
  const unit = /^unit "(.*)" not found/i.exec(message);
  if (unit) return t("v2.stock.imp.errNoUnit", { unit: unit[1] });
  const maker = /^manufacturer code "(.*)" not found/i.exec(message);
  if (maker) return t("v2.stock.imp.errNoMaker", { code: maker[1] });
  if (/quantity .* out of range/i.test(message)) return t("v2.stock.imp.errQty");
  return fallback(message);
}

export interface StockCheckRow extends ImportRow {
  parsed: StockRow;
  reasonText?: string;
}

export function stockCheckRows(
  parsed: readonly StockRow[],
  sent: readonly StockRow[],
  res: Pick<ImportStockResponse, "results"> | null,
  t: TFunction,
  values: (r: StockRow) => Record<string, string>,
  fallback: (m: string) => string,
): StockCheckRow[] {
  const verdict = new Map<number, ImportStockResponse["results"][number]>();
  for (const r of res?.results ?? []) {
    const row = sent[r.row];
    if (row) verdict.set(row.row, r);
  }
  return parsed.map((p): StockCheckRow => {
    const base = { line: p.row, values: values(p), parsed: p };
    const bad = (reason: string): StockCheckRow => ({ ...base, status: "error", reason, reasonText: reason });
    if (p.error) return bad(p.error);
    const v = verdict.get(p.row);
    if (v?.status === ImportStockStatus.CREATED) return { ...base, status: "new" };
    if (v?.status === ImportStockStatus.SKIPPED_EXISTS) return bad(t("v2.stock.imp.errExists"));
    return bad(v ? stockReason(v.message, t, fallback) : t("v2.stock.imp.errUnknown"));
  });
}
