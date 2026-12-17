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
  factor: number; // base units in that unit
  batchNumber: string;
  expiry: string; // as typed
  kind: ExpiryKind; // "default": the product's estimate, untouched
  receivedAt: string; // YYYY-MM-DD
  cost: number; // per base unit
}

export type NewBatchProblem = { product?: true; qty?: true; expiry?: "required" | "format" };

export function newBatchProblem(f: NewBatchForm): NewBatchProblem | null {
  const p: NewBatchProblem = {};
  if (!f.productId) p.product = true;
  const q = Number(f.qty);
  if (!/^\d+$/.test(f.qty) || q <= 0) p.qty = true;
  if (f.kind !== "none") {
    if (f.expiry.trim() === "") p.expiry = "required";
    else if (parseExpiry(f.expiry) === null) p.expiry = "format";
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
