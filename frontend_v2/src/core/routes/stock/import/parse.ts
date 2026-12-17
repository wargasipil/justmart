import type { TFunction } from "i18next";

import { downloadCsv } from "../../../lib/csv";
import { excelDate, type Sheet } from "../../../lib/sheet";
import { parseExpiry } from "../../purchasing/model/receive";

// The opening-stock import's file rules (old ImportStockDialog): one lot per
// row, keyed by SKU; quantity in the named pack (`satuan`) or the base unit;
// modal per BASE unit; expiry as printed on the pack ("0327", "31/03/2027")
// or YYYY-MM-DD, blank = does not expire; the pabrik by its CODE. The server
// (ImportStock dry_run) then judges each row exactly as the import will.

export const STOCK_ALIASES = {
  sku: ["sku"],
  quantity: ["quantity", "qty", "jumlah", "stok"],
  unit: ["unit", "satuan", "pack", "kemasan"],
  cost: ["cost", "cost_price", "harga", "harga_modal", "modal"],
  batchNumber: ["batch_number", "batch", "no_batch", "batchno", "nomor_batch"],
  expiryDate: ["expiry_date", "expiry", "kedaluwarsa", "exp", "ed"],
  manufacturerCode: ["manufacturer_code", "manufacturer", "pabrik", "kode_pabrik"],
} as const;
type Field = keyof typeof STOCK_ALIASES;
const REQUIRED: readonly Field[] = ["sku", "quantity"];

const toDigits = (s: string) => s.replace(/[.,\s]/g, "");

export interface StockRow {
  row: number; // the file's line (header = 1)
  sku: string;
  quantity: number;
  unit: string;
  cost: number;
  batchNumber: string;
  expiryDate: string; // YYYY-MM-DD, "" = does not expire
  manufacturerCode: string;
  raw: Record<string, string>;
  error?: string;
}

export type StockParse = { kind: "rows"; rows: StockRow[] } | { kind: "missing"; columns: string[] };

export function parseStock(sheet: Sheet, t: TFunction): StockParse {
  const map = Object.fromEntries(
    (Object.keys(STOCK_ALIASES) as Field[]).map((f) => [f, STOCK_ALIASES[f].find((a) => sheet.headers.includes(a)) ?? null]),
  ) as Record<Field, string | null>;
  const missing = REQUIRED.filter((f) => !map[f]);
  if (missing.length > 0) return { kind: "missing", columns: missing.map((f) => STOCK_ALIASES[f][0]) };
  const get = (r: Record<string, string>, f: Field) => (map[f] ? (r[map[f]] ?? "").trim() : "");
  const rows = sheet.rows.map((r, i): StockRow => {
    const sku = get(r, "sku");
    const qty = toDigits(get(r, "quantity"));
    const costText = get(r, "cost");
    const cost = toDigits(costText);
    const expiryText = excelDate(get(r, "expiryDate"));
    const expiry = expiryText === "" ? "" : parseExpiry(expiryText);
    let error: string | undefined;
    if (!sku) error = t("v2.stock.imp.errSku");
    else if (!/^\d+$/.test(qty) || Number(qty) <= 0) error = t("v2.stock.imp.errQty");
    else if (costText !== "" && !/^\d+$/.test(cost)) error = t("v2.stock.imp.errCost");
    else if (expiry === null) error = t("v2.stock.imp.errExpiry");
    return {
      row: i + 2,
      sku,
      quantity: /^\d+$/.test(qty) ? Number(qty) : 0,
      unit: get(r, "unit"),
      cost: /^\d+$/.test(cost) ? Number(cost) : 0,
      batchNumber: get(r, "batchNumber"),
      expiryDate: expiry ?? "",
      manufacturerCode: get(r, "manufacturerCode"),
      raw: r,
      error,
    };
  });
  return { kind: "rows", rows };
}

export function stockTemplateRows(rx: boolean): Record<string, string | number>[] {
  if (rx) {
    return [
      { sku: "PCT-500", jumlah: 200, satuan: "", modal: 400, no_batch: "B2601", kedaluwarsa: "12/2027", kode_pabrik: "" },
      { sku: "AMX-500", jumlah: 5, satuan: "box", modal: 1200, no_batch: "AX-77", kedaluwarsa: "30/06/2027", kode_pabrik: "" },
      { sku: "ORS-01", jumlah: 50, satuan: "", modal: 1500, no_batch: "", kedaluwarsa: "", kode_pabrik: "" },
    ];
  }
  return [
    { sku: "MIE-GRG", jumlah: 3, satuan: "dus", modal: 2900, no_batch: "", kedaluwarsa: "", kode_pabrik: "" },
    { sku: "AQ-600", jumlah: 48, satuan: "", modal: 3100, no_batch: "", kedaluwarsa: "", kode_pabrik: "" },
    { sku: "TEH-KTK", jumlah: 4, satuan: "pak", modal: 3600, no_batch: "TK2611", kedaluwarsa: "11/2027", kode_pabrik: "" },
  ];
}

export function downloadStockTemplate(rx: boolean, filename: string) {
  const keys = ["sku", "jumlah", "satuan", "modal", "no_batch", "kedaluwarsa", "kode_pabrik"];
  downloadCsv(
    filename,
    stockTemplateRows(rx),
    keys.map((k) => ({ key: k, header: k, text: k === "sku" || k === "no_batch" || k === "kode_pabrik" })),
  );
}
