import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { POStatus, PurchaseOrderItemSchema, PurchaseOrderSchema } from "@gen/purchasing_iface/v1/order_pb";

import { canClose, closePreview } from "./model/close";
import { cartShares, lineShares } from "./model/doc";
import { receivedQty, orderedQty } from "./model/status";

// card BF2 (v2.1.1): Tutup PO and the order discount in lot cost, the
// screen's halves of close_purchase_order.go and common.CartDiscountShares.

const item = (id: string, ordered: number, received: number, subtotal: bigint, shortQty = 0) =>
  create(PurchaseOrderItemSchema, {
    id,
    productId: "p-" + id,
    productName: "Produk " + id,
    orderedQty: ordered,
    receivedQty: received,
    shortQty,
    subtotal,
    unitName: "box",
    unitFactor: 10n,
  });

describe("Tutup PO", () => {
  it("is offered only on a partly received order @RESTOCK-49", () => {
    for (const [status, ok] of [
      [POStatus.PO_STATUS_DRAFT, false],
      [POStatus.PO_STATUS_SENT, false],
      [POStatus.PO_STATUS_PARTIALLY_RECEIVED, true],
      [POStatus.PO_STATUS_RECEIVED, false],
      [POStatus.PO_STATUS_CLOSED, false],
      [POStatus.PO_STATUS_VOIDED, false],
    ] as const) {
      expect(canClose(create(PurchaseOrderSchema, { status }))).toBe(ok);
    }
  });

  it("shows what will not come and the bill the server will set @RESTOCK-49", () => {
    // 2 lines: A 10 box ordered, 6 in; B 10 box, nothing in. Discount 1 000,
    // PPN 11 %, 2 000 paid. Same numbers as the Go test.
    const o = create(PurchaseOrderSchema, {
      status: POStatus.PO_STATUS_PARTIALLY_RECEIVED,
      items: [item("a", 100, 100, 6000n), item("b", 100, 0, 4000n)],
      cartDiscount: 1000n,
      ppnEnabled: true,
      ppnRate: 11,
      orderedTotal: 9990n,
      paidAmount: 2000n,
    });
    const p = closePreview(o);
    expect(p.short).toEqual([{ id: "b", productName: "Produk b", qty: 100, unitName: "box", unitFactor: 10 }]);
    expect(p.oldTotal).toBe(9990n);
    expect(p.total).toBe(5994n); // 6 000 - 600 discount + 594 PPN
    expect(p.owed).toBe(3994n);
  });

  it("rounds a partly delivered line half up and reads paid-ahead as credit @RESTOCK-49", () => {
    const o = create(PurchaseOrderSchema, {
      status: POStatus.PO_STATUS_PARTIALLY_RECEIVED,
      items: [item("a", 30, 10, 1000n)], // a third of 1 000 = 333.3 -> 333
      orderedTotal: 1000n,
      paidAmount: 500n,
    });
    const p = closePreview(o);
    expect(p.total).toBe(333n);
    expect(p.owed).toBe(-167n);
  });

  it("counts a closed line as complete in the progress figures @RESTOCK-49", () => {
    const o = create(PurchaseOrderSchema, { items: [item("a", 100, 60, 6000n, 40)] });
    expect(orderedQty(o)).toBe(60);
    expect(receivedQty(o)).toBe(60);
  });
});

describe("order discount in lot cost", () => {
  it("spreads like the server, to the rupiah @RESTOCK-48", () => {
    expect(cartShares(1000, [6000, 4000])).toEqual([600, 400]);
    expect(cartShares(100, [1000, 1000, 1000])).toEqual([34, 33, 33]);
    expect(cartShares(10, [100, 200])).toEqual([3, 7]);
    expect(cartShares(5000, [300, 700])).toEqual([300, 700]);
    expect(cartShares(0, [5, 5])).toEqual([0, 0]);
    // keyed by line id in id order, as CartDiscountSharesFor
    const m = lineShares([{ id: "b", subtotal: 1000n }, { id: "a", subtotal: 1000n }, { id: "c", subtotal: 1000n }], 100n);
    expect(m.get("a")).toBe(34);
    expect(m.get("b")).toBe(33);
  });
});
