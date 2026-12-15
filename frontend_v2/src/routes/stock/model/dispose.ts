import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

// Musnahkan (dispose of) a lot: a WRITE_OFF movement in that warehouse.
// RecordMovement stores qty as signed (stock out = negative) and refuses a
// movement that drives the lot below zero; it has no write_off_kind field, so
// the kind the user picked travels in the reason text.

export const writeOffKinds = ["EXPIRED", "DAMAGED", "LOST", "THEFT", "OTHER"] as const;
export type WriteOffKind = (typeof writeOffKinds)[number];

// kindKey is the old frontend's label key suffix (inventory.stocktake.writeOffKinds.*).
export const kindKey = (k: string) => k.toLowerCase();

export type DisposeProblem = "qtyRequired" | "qtyTooMuch" | null;

// readQty reads a typed quantity: digits only, empty = null.
export function readQty(text: string): number | null {
  const digits = text.replace(/\D/g, "");
  return digits === "" ? null : Number(digits);
}

// disposeProblem checks the quantity to dispose of: 1..what is on hand.
export function disposeProblem(qty: number | null, onHand: number): DisposeProblem {
  if (qty === null || qty <= 0) return "qtyRequired";
  if (qty > onHand) return "qtyTooMuch";
  return null;
}

// writeOffRequest is the RecordMovement call for a disposal: the quantity
// out (negative), the reason "<kind label>" plus the note when there is one.
export function writeOffRequest(batchId: string, qty: number, kindLabel: string, note: string) {
  const extra = note.trim();
  return {
    batchId,
    qty: -Math.abs(qty),
    type: MovementType.WRITE_OFF,
    reason: extra ? `${kindLabel} — ${extra}` : kindLabel,
  };
}
