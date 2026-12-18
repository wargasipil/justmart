import type { CsvColumn } from "../../../lib/csv";
import { shownExpiry } from "../../../lib/expiry";
import { kindOf, type MovementLike } from "./movements";

// The Mutasi stok list's Ekspor CSV: every movement matching the list's
// warehouse, period, type and search (all pages), newest first as on screen.
// The old list's six columns (time, product, batch, type, qty, reason) plus
// what v2's movements carry for the screen: SKU, expiry, warehouse, unit, the
// lot's stock after the movement and who did it.

export interface ExportMovement extends MovementLike {
  createdAt: bigint;
  productName: string;
  productSku: string;
  batchNumber: string;
  expiryDate: string;
  warehouseName: string;
  baseUnit: string;
  balanceAfter: bigint;
  userName: string;
}

export interface MovementCsvRow extends Record<string, unknown> {
  time: string;
  product: string;
  sku: string;
  batch: string;
  expiry: string;
  warehouse: string;
  kind: string;
  qty: number;
  unit: string;
  after: number;
  user: string;
  note: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

// stamp: unix seconds as local "YYYY-MM-DD HH:mm" (sorts as text).
export function stamp(sec: bigint): string {
  if (sec <= 0n) return "";
  const d = new Date(Number(sec) * 1000);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// movementCsvRow: one movement's line. `kindName` names the type as the
// screen does ("Jual", "Opname"); a stocktake's note drops its
// "Stocktake:" prefix, like the screen.
export function movementCsvRow(m: ExportMovement, kindName: (kind: string) => string): MovementCsvRow {
  const kind = kindOf(m);
  return {
    time: stamp(m.createdAt),
    product: m.productName,
    sku: m.productSku,
    batch: m.batchNumber,
    expiry: shownExpiry(m.expiryDate),
    warehouse: m.warehouseName,
    kind: kindName(kind),
    qty: m.qty,
    unit: m.baseUnit,
    after: Number(m.balanceAfter),
    user: m.userName,
    note: kind === "count" ? m.reason.replace(/^stocktake:\s*/i, "") : m.reason,
  };
}

const ORDER: (keyof MovementCsvRow)[] = ["time", "product", "sku", "batch", "expiry", "warehouse", "kind", "qty", "unit", "after", "user", "note"];

// movementCsvColumns: the headers (v2.stock.mov.csv.<key>); SKU and batch
// numbers are written as text so leading zeros stay.
export function movementCsvColumns(t: (k: string) => string): CsvColumn<MovementCsvRow>[] {
  return ORDER.map((key) => ({ key, header: t(`v2.stock.mov.csv.${String(key)}`), text: key === "sku" || key === "batch" }));
}

// movementsCsvName: mutasi-stok-<warehouse code or name>-<yyyy-mm-dd>.csv
export function movementsCsvName(warehouse: string, now = new Date()): string {
  const slug = warehouse
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `mutasi-stok${slug ? `-${slug}` : ""}-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.csv`;
}
