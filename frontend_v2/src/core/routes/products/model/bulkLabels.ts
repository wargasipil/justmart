import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { isCode128Encodable } from "../../../lib/barcode";
import { clampInt, MAX_LABELS_PER_JOB, type LabelSpec, type SheetCell } from "../../../lib/labelSheet";
import { labelUnits } from "../../../lib/labelUnits";

// The bulk label dialog's model (card CF3): the picked products, one copies
// number for all, a per-product override, and which unit's price each label
// carries (the base unit unless the user picks a pack). Pure, so it is unit
// tested; the dialog only draws it.

export interface BulkLine {
  product: Product;
  // the unit whose price goes on the label ("" = the product's own unit row).
  unitId: string;
  // the per-product override as typed; "" = use the number for all.
  copies: string;
}

// baseLabelUnit is the unit a label prints by default: the live, sellable
// base unit (as the single-product dialog), else the first offered.
export function baseLabelUnit(p: Product): string {
  return p.units.find((u) => u.isBase && u.active && u.sellable)?.id ?? labelUnits(p)[0].id;
}

export function bulkLines(products: readonly Product[]): BulkLine[] {
  return products.map((product) => ({ product, unitId: baseLabelUnit(product), copies: "" }));
}

// printableLine: only a printable-ASCII SKU gets a code (the server refuses
// the rest); such products are listed but left out of the job.
export const printableLine = (l: BulkLine) => isCode128Encodable(l.product.sku);

// lineCopies is what one line prints: its override, else the number for all;
// always 1..MAX_LABELS_PER_JOB.
export function lineCopies(l: BulkLine, all: string | number): number {
  return clampInt(l.copies.trim() === "" ? all : l.copies, 1, MAX_LABELS_PER_JOB);
}

// totalLabels counts the job (printable lines only).
export function totalLabels(lines: readonly BulkLine[], all: string | number): number {
  return lines.filter(printableLine).reduce((n, l) => n + lineCopies(l, all), 0);
}

export const overCap = (lines: readonly BulkLine[], all: string | number) => totalLabels(lines, all) > MAX_LABELS_PER_JOB;

// lineLabel is the label text of a line: name, SKU, the chosen unit's price.
export function lineLabel(l: BulkLine, money: (n: bigint) => string): LabelSpec {
  const units = labelUnits(l.product);
  const unit = units.find((u) => u.id === l.unitId) ?? units[0];
  return { name: l.product.name, sku: l.product.sku, unitName: unit.name, price: money(unit.price) };
}

// requestItems is PrintProductLabels' items (thermal).
export function requestItems(lines: readonly BulkLine[], all: string | number) {
  return lines.filter(printableLine).map((l) => ({ productId: l.product.id, productUnitId: l.unitId, copies: lineCopies(l, all) }));
}

// sheetCells is the A4 sheet's cells; codeOf makes a SKU's barcode or QR markup.
export function sheetCells(
  lines: readonly BulkLine[],
  all: string | number,
  money: (n: bigint) => string,
  codeOf: (sku: string) => string,
): SheetCell[] {
  return lines.filter(printableLine).map((l) => ({ label: lineLabel(l, money), code: codeOf(l.product.sku), copies: lineCopies(l, all) }));
}
