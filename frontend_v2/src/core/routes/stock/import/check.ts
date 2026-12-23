import type { ImportRow } from "@wargasipil/san-ui-kit";
import { ConnectError } from "@connectrpc/connect";
import type { TFunction } from "i18next";

import { type ImportStockResponse, type ImportStockResult, ImportStockStatus } from "@gen/inventory_iface/v1/batch_pb";

import { describeError } from "../../../lib/errors";
import { formatTypedError, typedErrorFromMessages } from "../../../lib/typedErrors";

import type { StockRow } from "./parse";

// The stock import's "Periksa" rows: the file's own checks, then the server's
// verdict on the rest (ImportStock dry_run). A lot that is already there (same
// SKU and batch number) is skipped, never doubled: it shows as a wrong row
// with that reason, so the count on the import button is what will be added.

// stockRowReason: a refused row in the shop's language, from its typed error
// (commonError / batchError, docs/errors.md: "Satuan box tidak ada di
// Paracetamol 500 (SKU PCT-500)"); a row without one shows its token's text
// or the generic message, never the server's own words.
export function stockRowReason(r: ImportStockResult): string {
  const te = typedErrorFromMessages(r.commonError, r.batchError);
  return te ? formatTypedError(te) : describeError(new ConnectError(r.message));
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
  values: (r: StockRow) => ImportRow["values"],
  reasonOf: (r: ImportStockResult) => string = stockRowReason,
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
    return bad(v ? reasonOf(v) : t("v2.stock.imp.errUnknown"));
  });
}
