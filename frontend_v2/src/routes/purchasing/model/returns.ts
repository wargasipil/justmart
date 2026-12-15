// "Retur barang": goods that came in on an order going back to the supplier.
// Each received lot still in stock can go back, up to what is left of it, in
// the unit it came in. Pure.

export interface ReturnLine {
  receiptItemId: string;
  receiptNo: string;
  productId: string;
  batchNumber: string;
  expiry: string; // YYYY-MM-DD
  unitName: string;
  factor: number;
  max: number; // in the unit
  cost: number; // per BASE unit
  qty: string;
}

export interface ReturnForm {
  reason: string;
  returnedAt: string; // YYYY-MM-DD
  note: string;
  lines: ReturnLine[];
}

export interface ReceiptLike {
  receiptNo: string;
  voidedAt: bigint;
  items: readonly {
    id: string;
    productId: string;
    batchNumber: string;
    expiryDate: string;
    unitName: string;
    unitFactor: bigint;
    returnableQty: bigint; // base units still on hand from this lot
    unitCostPrice: bigint; // per base
  }[];
}

// startReturn lists every lot of the order's live receipts that still has
// stock, each starting at 0.
export function startReturn(receipts: readonly ReceiptLike[], today: string): ReturnForm {
  const lines: ReturnLine[] = [];
  for (const r of receipts) {
    if (r.voidedAt > 0n) continue;
    for (const it of r.items) {
      const factor = Number(it.unitFactor) || 1;
      const max = Math.floor(Number(it.returnableQty) / factor);
      if (max <= 0) continue;
      lines.push({
        receiptItemId: it.id,
        receiptNo: r.receiptNo,
        productId: it.productId,
        batchNumber: it.batchNumber,
        expiry: it.expiryDate,
        unitName: it.unitName,
        factor,
        max,
        cost: Number(it.unitCostPrice),
        qty: "0",
      });
    }
  }
  return { reason: "", returnedAt: today, note: "", lines };
}

const qtyOf = (l: ReturnLine) => (/^\d+$/.test(l.qty.trim()) ? Number(l.qty) : -1);

// returnValue is what the supplier owes back: qty x size x cost per base.
export const returnValue = (f: ReturnForm) => f.lines.reduce((s, l) => s + Math.max(0, qtyOf(l)) * l.factor * l.cost, 0);
export const returnCount = (f: ReturnForm) => f.lines.reduce((s, l) => s + Math.max(0, qtyOf(l)), 0);

export interface ReturnErrors {
  reason?: boolean;
  none?: boolean;
  returnedAt?: boolean;
  lines: Record<string, boolean>;
}

// checkReturn: a reason; each quantity a whole number from 0 to what is left of
// the lot, at least one above 0; the day not in the future.
export function checkReturn(f: ReturnForm, today: string): ReturnErrors {
  const e: ReturnErrors = { lines: {} };
  if (!f.reason.trim()) e.reason = true;
  if (f.returnedAt > today) e.returnedAt = true;
  for (const l of f.lines) {
    const q = qtyOf(l);
    if (q < 0 || q > l.max) e.lines[l.receiptItemId] = true;
  }
  if (Object.keys(e.lines).length === 0 && returnCount(f) === 0) e.none = true;
  return e;
}

export const hasReturnErrors = (e: ReturnErrors) => !!e.reason || !!e.none || !!e.returnedAt || Object.keys(e.lines).length > 0;

export function returnRequestOf(poId: string, f: ReturnForm) {
  return {
    purchaseOrderId: poId,
    returnedAt: f.returnedAt,
    reason: f.reason.trim(),
    note: f.note.trim(),
    lines: f.lines.filter((l) => qtyOf(l) > 0).map((l) => ({ purchaseReceiptItemId: l.receiptItemId, qty: qtyOf(l) })),
  };
}
