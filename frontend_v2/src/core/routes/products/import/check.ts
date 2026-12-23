import type { ImportRow } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import { type ImportProductResult, type ImportProductsResponse, ImportProductStatus } from "@gen/inventory_iface/v1/product_pb";

import type { ParsedRow } from "./parse";

// The "Periksa" step's rows: the file's own checks first (a row the browser
// already knows is wrong never goes to the server), then the server's verdict
// on the rest (ImportProducts dry_run: new, update with what changes, already
// the same, a repeated SKU, or refused with a reason). `sent` are the rows
// that went to the server, in order: result.row indexes them.

export const CHANGE_KEYS = ["name", "price", "units", "prescription"] as const;

export function changesText(changes: readonly string[], t: TFunction): string {
  const known = CHANGE_KEYS.filter((k) => changes.includes(k));
  if (known.length === 0) return t("v2.products.imp.update");
  return t("v2.products.imp.changes", { what: known.map((k) => t(`v2.products.imp.change.${k}`)).join(", ") });
}

// serverReason turns a refused row's message (a stable token, or the server's
// own words) into the sentence the row shows.
export function serverReason(message: string, t: TFunction, fallback: (m: string) => string): string {
  const imp = /^import\.([a-z_]+)$/.exec(message);
  if (imp) {
    const key = `v2.products.imp.err.${imp[1]}`;
    const text = t(key);
    if (text !== key) return text;
  }
  return fallback(message);
}

export interface ProductCheckRow extends ImportRow {
  parsed: ParsedRow;
  reasonText?: string;
}

export function productCheckRows(
  parsed: readonly ParsedRow[],
  sent: readonly ParsedRow[],
  res: Pick<ImportProductsResponse, "results"> | null,
  t: TFunction,
  values: (r: ParsedRow) => ImportRow["values"],
  fallback: (m: string) => string,
  // A refused row's typed error (commonError / productError, docs/errors.md)
  // formatted with its data; undefined = none, the token words apply.
  typed?: (r: ImportProductResult) => string | undefined,
): ProductCheckRow[] {
  const verdict = new Map<number, ImportProductsResponse["results"][number]>();
  for (const r of res?.results ?? []) {
    const row = sent[r.row];
    if (row) verdict.set(row.row, r);
  }
  return parsed.map((p): ProductCheckRow => {
    const base = { line: p.row, values: values(p), parsed: p };
    if (p.error) return { ...base, status: "error", reason: p.error, reasonText: p.error };
    const v = verdict.get(p.row);
    switch (v?.status) {
      case ImportProductStatus.CREATED:
        return { ...base, status: "new" };
      case ImportProductStatus.UPDATED:
        return { ...base, status: "update", badge: changesText(v.changes, t) };
      case ImportProductStatus.UNCHANGED:
        return { ...base, status: "update", badge: t("v2.products.imp.same") };
      case ImportProductStatus.SKIPPED_DUPLICATE: {
        const reason = t("v2.products.imp.err.sku_repeated");
        return { ...base, status: "error", reason, reasonText: reason };
      }
      default: {
        const reason = v ? (typed?.(v) ?? serverReason(v.message, t, fallback)) : t("v2.products.imp.err.unknown");
        return { ...base, status: "error", reason, reasonText: reason };
      }
    }
  });
}
