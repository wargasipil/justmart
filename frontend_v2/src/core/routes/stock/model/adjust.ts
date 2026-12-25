import { ExpirySource } from "@gen/inventory_iface/v1/batch_pb";
import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

import { type ExpiryKind, parseExpiry } from "../../purchasing/model/receive";

// Koreksi stok and Tambah batch: the two ways stock comes in (or a count is
// corrected) without a purchase order. Pure rules; the dialogs only render.

// --- Koreksi stok (ADJUSTMENT) -------------------------------------------

export const adjustReasons = ["FOUND", "MISCOUNT", "ENTRY", "OTHER"] as const;
export type AdjustReason = (typeof adjustReasons)[number];
export type AdjustDirection = "add" | "remove";

export type AdjustProblem = { qty?: "required" | "tooMuch"; note?: "required" };

// adjustProblem: a whole number above zero; taking away at most what the lot
// holds in that warehouse; "Lainnya" needs the note that says why.
export function adjustProblem(dir: AdjustDirection, qty: number | null, onHand: number, reason: AdjustReason, note: string): AdjustProblem | null {
  const p: AdjustProblem = {};
  if (qty === null || qty <= 0) p.qty = "required";
  else if (dir === "remove" && qty > onHand) p.qty = "tooMuch";
  if (reason === "OTHER" && note.trim() === "") p.note = "required";
  return p.qty || p.note ? p : null;
}

// adjustReason is the text stored on the movement: the reason's label, then
// the note.
export function adjustReason(label: string, note: string): string {
  const n = note.trim();
  return n ? `${label} — ${n}` : label;
}

export function adjustRequest(batchId: string, qty: number, reason: string) {
  return { batchId, qty, type: MovementType.ADJUSTMENT, reason };
}

// signedQty: the movement's quantity, negative when stock is taken away.
export const signedQty = (dir: AdjustDirection, qty: number) => (dir === "remove" ? -Math.abs(qty) : Math.abs(qty));

// --- Tambah batch (CreateBatch) ----------------------------------------------

export interface NewBatchForm {
  productId: string;
  qty: string; // in the chosen unit
  unitId: string; // the chosen unit ("" = the base unit)
  factor: number; // base units in that unit
  batchNumber: string;
  expiry: string; // as typed
  kind: ExpiryKind; // "default": the product's estimate, untouched
  receivedAt: string; // YYYY-MM-DD
  cost: number; // per CHOSEN unit, as the invoice says it ("Rp 65.000 per box")
}

export type NewBatchProblem = { product?: true; qty?: true; expiry?: "required" | "format" | "past" };

// newBatchExpired: the typed expiry is already before today (a lot can still
// be sold ON its expiry date, as the server's common.ExpiryPassed says).
export function newBatchExpired(f: Pick<NewBatchForm, "expiry" | "kind">, today: string): boolean {
  if (f.kind === "none") return false;
  const iso = parseExpiry(f.expiry);
  return !!iso && iso < today;
}

// newBatchProblem: what stops Simpan. In a pharmacy an expiry already past is
// refused, like Terima barang does (the server's batch.expiry_past); a shop
// only gets a warning under the field (newBatchExpired).
export function newBatchProblem(f: NewBatchForm, opts: { today?: string; pharmacy?: boolean } = {}): NewBatchProblem | null {
  const p: NewBatchProblem = {};
  if (!f.productId) p.product = true;
  const q = Number(f.qty);
  if (!/^\d+$/.test(f.qty) || q <= 0) p.qty = true;
  if (f.kind !== "none") {
    if (f.expiry.trim() === "") p.expiry = "required";
    else if (parseExpiry(f.expiry) === null) p.expiry = "format";
    else if (opts.pharmacy && opts.today && newBatchExpired(f, opts.today)) p.expiry = "past";
  }
  return Object.keys(p).length ? p : null;
}

// newBatchExpiry: the date and where it came from. A default the user left
// alone stays DEFAULT (the shelf check's worklist); a typed one is ENTERED.
export function newBatchExpiry(f: Pick<NewBatchForm, "expiry" | "kind">): { expiryDate: string; expirySource: ExpirySource } {
  if (f.kind === "none") return { expiryDate: "", expirySource: ExpirySource.NONE };
  return {
    expiryDate: parseExpiry(f.expiry) ?? "",
    expirySource: f.kind === "default" ? ExpirySource.DEFAULT : ExpirySource.ENTERED,
  };
}

export const baseQty = (f: Pick<NewBatchForm, "qty" | "factor">) => Number(f.qty) * Math.max(1, f.factor);

// newBatchCost is the cost part of CreateBatch. In a pack the price is sent as
// typed (pack_cost_price + the unit): the server keeps it exactly on the lot
// and derives the per-base cost, the way a restock order's line does. A box
// of 30 at Rp 65.000 stays 65.000, where 2.167 x 30 would be 65.010. On the
// base unit the price simply is the cost per base.
export function newBatchCost(f: Pick<NewBatchForm, "unitId" | "factor" | "cost">): { costPrice: number; packCostPrice: number; productUnitId: string } {
  if (f.factor > 1 && f.unitId) return { costPrice: 0, packCostPrice: f.cost, productUnitId: f.unitId };
  return { costPrice: f.cost, packCostPrice: 0, productUnitId: "" };
}

// perBaseCost: what one base unit of the lot costs, half-up, the figure the
// server stores beside the exact pack price (common.NetUnitCost(pack, factor)).
export function perBaseCost(f: Pick<NewBatchForm, "factor" | "cost">): number {
  const n = Math.max(1, f.factor);
  return n === 1 ? f.cost : Math.floor((f.cost * 100 + n * 50) / (n * 100));
}
