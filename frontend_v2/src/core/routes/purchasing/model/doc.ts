// The restock order's page as a document: what each delivery brought in
// (product, quantity in the unit it came in, batch, expiry), what each return
// sent back, and the cost per base unit a line works out to. Pure.

import type { ExpirySource } from "@gen/inventory_iface/v1/batch_pb";

import { hasNoExpiry } from "../../../lib/expiry";

// A line of the order (PurchaseOrderItem fields the document reads).
export interface OrderItemLike {
  id: string;
  productId: string;
  productName: string;
  productSku: string;
}

export interface DocLine {
  key: string;
  name: string;
  sku: string;
  qty: number; // in `unit`
  unit: string;
  batch: string;
  expiry: string; // YYYY-MM-DD, "" when the goods do not expire
}

export interface ReceiptItemLike {
  id: string;
  purchaseOrderItemId: string;
  productId: string;
  qty: number; // base units
  unitName: string;
  unitFactor: bigint;
  batchNumber: string;
  expiryDate: string;
  expirySource: ExpirySource;
}

export interface ReturnItemLike {
  id: string;
  purchaseReceiptItemId: string;
  purchaseOrderItemId: string;
  productId: string;
  qty: number; // base units
  unitName: string;
  unitFactor: bigint;
}

function itemOf(items: readonly OrderItemLike[], poItemId: string, productId: string) {
  return items.find((it) => it.id === poItemId) ?? items.find((it) => it.productId === productId);
}

const inUnit = (base: number, factor: bigint) => base / (Number(factor) || 1);

// deliveryLines is what one delivery brought in, in the order's line order.
export function deliveryLines(items: readonly OrderItemLike[], receiptItems: readonly ReceiptItemLike[]): DocLine[] {
  const order = (id: string) => {
    const i = items.findIndex((it) => it.id === id);
    return i < 0 ? items.length : i;
  };
  return [...receiptItems]
    .sort((a, b) => order(a.purchaseOrderItemId) - order(b.purchaseOrderItemId))
    .map((r) => {
      const it = itemOf(items, r.purchaseOrderItemId, r.productId);
      return {
        key: r.id,
        name: it?.productName ?? "—",
        sku: it?.productSku ?? "",
        qty: inUnit(r.qty, r.unitFactor),
        unit: r.unitName,
        batch: r.batchNumber,
        expiry: hasNoExpiry(r) ? "" : r.expiryDate,
      };
    });
}

// returnLines is what one return sent back, with each lot's batch and expiry
// read from the delivery it came in on.
export function returnLines(
  items: readonly OrderItemLike[],
  receiptItems: readonly ReceiptItemLike[],
  returnItems: readonly ReturnItemLike[],
): DocLine[] {
  return returnItems.map((r) => {
    const it = itemOf(items, r.purchaseOrderItemId, r.productId);
    const lot = receiptItems.find((x) => x.id === r.purchaseReceiptItemId);
    return {
      key: r.id,
      name: it?.productName ?? "—",
      sku: it?.productSku ?? "",
      qty: inUnit(r.qty, r.unitFactor),
      unit: r.unitName,
      batch: lot?.batchNumber ?? "",
      expiry: !lot || hasNoExpiry(lot) ? "" : lot.expiryDate,
    };
  });
}

// netUnitCost is what one BASE unit of a line costs: the line's net (after
// its discount) over its base quantity, PPN included when the order has it
// (PPN is part of what the goods cost the shop). It mirrors the server's
// common.NetUnitCost (scale first, round half up once), so the figure is the
// cost the received lot will carry. With no quantity it is the per-base
// price itself (`grossPerBase`).
export function netUnitCost(net: number, baseQty: number, ppnRate: number, grossPerBase = 0): number {
  const rate = Math.max(0, Math.min(100, ppnRate || 0));
  const scale = 100 + rate;
  if (baseQty <= 0) return Math.floor((grossPerBase * scale + 50) / 100);
  return Math.floor((net * scale + baseQty * 50) / (baseQty * 100));
}

// cartShares spreads the order discount (cart_discount) over the lines by
// their NET subtotal, the way the server's common.CartDiscountShares does
// (card BF2): floor of each proportional share, then the leftover rupiah one
// each to the largest remainders (ties: the earlier line). Index-aligned with
// subtotals; the order's lines go in id order on the server.
export function cartShares(cart: number, subtotals: readonly number[]): number[] {
  // BigInt inside: cart x subtotal can pass 2^53 on a big order.
  const subs = subtotals.map((v) => BigInt(Math.round(v)));
  const out = subs.map(() => 0n);
  const total = subs.reduce((s, v) => s + (v > 0n ? v : 0n), 0n);
  let c = BigInt(Math.round(cart));
  if (c <= 0n || total <= 0n) return out.map(Number);
  if (c > total) c = total;
  const rems: { i: number; r: bigint }[] = [];
  let given = 0n;
  subs.forEach((s, i) => {
    if (s <= 0n) return;
    out[i] = (c * s) / total;
    given += out[i]!;
    rems.push({ i, r: (c * s) % total });
  });
  rems.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; given < c && k < rems.length; k++, given++) out[rems[k]!.i]! += 1n;
  return out.map(Number);
}

// lineShares is each line's share of the order discount, by line id.
export function lineShares(items: readonly { id: string; subtotal: bigint }[], cart: bigint): Map<string, number> {
  const sorted = [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const shares = cartShares(Number(cart), sorted.map((it) => Number(it.subtotal)));
  return new Map(sorted.map((it, i) => [it.id, shares[i]!]));
}
