import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { statusKey } from "./status";

// Tutup PO (card BF2): a partly received order the supplier will not finish
// is closed with what came in. These mirror ClosePurchaseOrder on the server
// (close_purchase_order.go), so the dialog can say what the bill becomes
// before the owner confirms. Pure, tested in purchasing.test.ts.

// canClose: only a partly received order (nothing came in = cancel it).
export const canClose = (o: PurchaseOrder) => statusKey(o.status) === "partial";

// expectedOf is what a line still expects (BASE units): ordered minus what a
// Tutup PO declared no longer coming.
export const expectedOf = (it: { orderedQty: number; shortQty: number }) => it.orderedQty - it.shortQty;

const scale = (v: bigint, num: bigint, den: bigint) => (den <= 0n ? v : (v * num + den / 2n) / den);

export interface ClosePreview {
  // lines that will not come: product, how many (BASE units), the line's unit
  short: { id: string; productName: string; qty: number; unitName: string; unitFactor: number }[];
  oldTotal: bigint;
  total: bigint;
  // what is still to pay after closing (negative = paid beyond the bill)
  owed: bigint;
}

// closePreview is the order after Tutup PO: each line keeps what arrived,
// its net subtotal scales to that (round half up), the order discount scales
// with the subtotal, PPN is recomputed on what is left.
export function closePreview(o: PurchaseOrder): ClosePreview {
  let oldSub = 0n;
  let newSub = 0n;
  const short: ClosePreview["short"] = [];
  for (const it of o.items) {
    oldSub += it.subtotal;
    const expected = BigInt(expectedOf(it));
    let keep = BigInt(it.receivedQty);
    if (keep > expected) keep = expected;
    const cut = expected - keep;
    let sub = it.subtotal;
    if (cut > 0n) {
      sub = scale(it.subtotal, keep, expected);
      short.push({ id: it.id, productName: it.productName, qty: Number(cut), unitName: it.unitName, unitFactor: Number(it.unitFactor) || 1 });
    }
    newSub += sub;
  }
  let cart = oldSub > 0n ? scale(o.cartDiscount, newSub, oldSub) : o.cartDiscount;
  if (cart > newSub) cart = newSub;
  if (cart < 0n) cart = 0n;
  const dpp = newSub - cart;
  const rate = BigInt(Math.max(0, Math.min(100, o.ppnRate || 11)));
  const ppn = o.ppnEnabled ? (dpp * rate + 50n) / 100n : 0n;
  const total = dpp + ppn;
  return { short, oldTotal: o.orderedTotal, total, owed: total - o.paidAmount - o.returnedAmount };
}
