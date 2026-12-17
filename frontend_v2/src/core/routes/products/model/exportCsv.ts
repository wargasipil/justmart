import type { CsvColumn } from "../../../lib/csv";

// The products list's Ekspor CSV: every product matching the list's search
// and filters (not just the page), with the old list's twelve columns in the
// old order (frontend/src/routes/inventory/productListColumns.tsx
// exportProductsCsv). Numbers stay plain numbers so a spreadsheet can sum
// them; the SKU is written as text so "007" keeps its zeros.

// The fields of a Product this file reads.
export interface ExportProduct {
  sku: string;
  name: string;
  unit: string;
  unitPrice: bigint;
  readyStock: bigint;
  onOrderStock: bigint;
  lastStocktakeDate: string;
  lastRestockPrice: bigint;
  lastRestockQty: bigint;
  lastRestockDiscountType: string;
  lastRestockDiscountValue: bigint;
  lastRestockArrivedAt: bigint;
  lastRestockSupplierId: string;
}

export interface ProductCsvRow extends Record<string, unknown> {
  sku: string;
  name: string;
  unit: string;
  unitPrice: number;
  ready: number;
  onOrder: number;
  lastOpname: string;
  lastRestockPrice: number | "";
  lastRestockQty: number | "";
  lastRestockDiscount: string;
  lastRestockArrived: string;
  lastSupplier: string;
}

// The old list's header keys (the old locale files, shared with v2).
export const productCsvHeaders: readonly [keyof ProductCsvRow, string][] = [
  ["sku", "inventory.products.sku"],
  ["name", "inventory.products.name"],
  ["unit", "inventory.products.unit"],
  ["unitPrice", "inventory.products.unitPrice"],
  ["ready", "inventory.products.readyStock"],
  ["onOrder", "inventory.products.onOrder"],
  ["lastOpname", "inventory.products.lastStocktake"],
  ["lastRestockPrice", "inventory.products.lastRestockPrice"],
  ["lastRestockQty", "inventory.products.lastRestockQty"],
  ["lastRestockDiscount", "inventory.products.lastRestockDiscount"],
  ["lastRestockArrived", "inventory.products.lastRestockArrived"],
  ["lastSupplier", "inventory.products.lastSupplier"],
];

export function productCsvColumns(t: (key: string) => string): CsvColumn<ProductCsvRow>[] {
  return productCsvHeaders.map(([key, header]) => ({ key, header: t(header), text: key === "sku" }));
}

// discountCell: a percent discount (stored in basis points) as "10%", a
// fixed one as its rupiah amount; none = "".
export function discountCell(type: string, value: bigint): string {
  if (value === 0n) return "";
  return type === "PERCENT" ? `${Number(value) / 100}%` : String(value);
}

const pad = (n: number) => String(n).padStart(2, "0");

// localStamp: unix seconds as local "YYYY-MM-DD HH:mm" (sorts as text in a
// spreadsheet); 0 = "".
export function localStamp(sec: bigint): string {
  if (sec <= 0n) return "";
  const d = new Date(Number(sec) * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// productCsvRow is one product's line. The restock columns stay empty until
// a delivery recorded one (lastRestockArrivedAt is the "has restock" mark).
export function productCsvRow(p: ExportProduct, supplierName: (id: string) => string): ProductCsvRow {
  const restocked = p.lastRestockArrivedAt > 0n;
  return {
    sku: p.sku,
    name: p.name,
    unit: p.unit,
    unitPrice: Number(p.unitPrice),
    ready: Number(p.readyStock),
    onOrder: Number(p.onOrderStock),
    lastOpname: p.lastStocktakeDate || "",
    lastRestockPrice: restocked ? Number(p.lastRestockPrice) : "",
    lastRestockQty: restocked ? Number(p.lastRestockQty) : "",
    lastRestockDiscount: restocked ? discountCell(p.lastRestockDiscountType, p.lastRestockDiscountValue) : "",
    lastRestockArrived: localStamp(p.lastRestockArrivedAt),
    lastSupplier: p.lastRestockSupplierId ? supplierName(p.lastRestockSupplierId) : "",
  };
}

// productsCsvName: produk-<yyyy-mm-dd>.csv (or obat- in a pharmacy, the
// shop's own word for its catalog).
export function productsCsvName(noun: string, now = new Date()): string {
  return `${noun}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
}
