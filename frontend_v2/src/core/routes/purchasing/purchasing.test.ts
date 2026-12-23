import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { POStatus, PurchaseOrderItemSchema, PurchaseOrderSchema } from "@gen/purchasing_iface/v1/order_pb";

import {
  addProduct,
  checkForm,
  errorCount,
  fillSuggestions,
  formOf,
  lineDiscount,
  newForm,
  overAgreed,
  type ProductLike,
  requestOf,
  setLine,
  setSupplier,
  setUnit,
  suggestionsOf,
  totalsOf,
  type UnitLike,
} from "./model/lines";
import { listWindow, periodWindow } from "./model/period";
import { baseOf, checkReceive, chooseUnit, defaultExpiry, hasErrors, mixedQty, parseExpiry, requestOf as receiveRequest, startReceive } from "./model/receive";
import { checkReturn, hasReturnErrors, returnRequestOf, returnValue, startReturn } from "./model/returns";
import { canCancel, canEdit, canPay, canReturn, chipCounts, lateDays, nextAction, requestOfQuick, stepsOf } from "./model/status";

const po = (status: POStatus, over: Omit<MessageInitShape<typeof PurchaseOrderSchema>, "$typeName"> = {}) =>
  create(PurchaseOrderSchema, { id: "po1", status, orderedTotal: 100_000n, outstanding: 100_000n, ...over });

const unit = (id: string, name: string, factor: number, isBase = false): UnitLike => ({
  id,
  name,
  factor: BigInt(factor),
  isBase,
  active: true,
  purchasable: true,
  sortOrder: factor,
});

const paracetamol: ProductLike = {
  id: "p1",
  name: "Paracetamol 500",
  sku: "PCT-500",
  unit: "tablet",
  units: [unit("tab", "tablet", 1, true), unit("strip", "strip", 10), unit("box", "box", 100)],
  readyStock: 30n,
  onOrderStock: 0n,
  lastRestockPrice: 450n,
  manufacturerId: "m1",
  manufacturerIds: ["m1", "m2"],
};

describe("restock status", () => {
  it("the fast button and the track follow the status @RESTOCK-12", () => {
    expect(nextAction(po(POStatus.PO_STATUS_DRAFT))).toBe("send");
    expect(nextAction(po(POStatus.PO_STATUS_SENT))).toBe("receive");
    expect(nextAction(po(POStatus.PO_STATUS_PARTIALLY_RECEIVED))).toBe("receiveRest");
    expect(nextAction(po(POStatus.PO_STATUS_RECEIVED))).toBe("pay");
    expect(nextAction(po(POStatus.PO_STATUS_RECEIVED, { outstanding: 0n }))).toBeNull();
    expect(nextAction(po(POStatus.PO_STATUS_CLOSED, { outstanding: 0n }))).toBeNull();
    expect(nextAction(po(POStatus.PO_STATUS_VOIDED))).toBeNull();

    // Cancel while nothing came in; return once some did; pay once sent and owed.
    expect(canCancel(po(POStatus.PO_STATUS_SENT))).toBe(true);
    expect(canCancel(po(POStatus.PO_STATUS_PARTIALLY_RECEIVED))).toBe(false);
    expect(canReturn(po(POStatus.PO_STATUS_SENT))).toBe(false);
    expect(canReturn(po(POStatus.PO_STATUS_CLOSED))).toBe(true);
    expect(canPay(po(POStatus.PO_STATUS_DRAFT))).toBe(false);
    expect(canPay(po(POStatus.PO_STATUS_PARTIALLY_RECEIVED))).toBe(true);
    expect(canPay(po(POStatus.PO_STATUS_RECEIVED, { outstanding: -5_000n }))).toBe(false);
    expect(canEdit(po(POStatus.PO_STATUS_DRAFT, { editable: true }))).toBe(true);
    expect(canEdit(po(POStatus.PO_STATUS_SENT, { editable: true }))).toBe(true); // nothing came in yet
    expect(canEdit(po(POStatus.PO_STATUS_PARTIALLY_RECEIVED, { editable: false }))).toBe(false);

    const states = (s: POStatus, over = {}) => stepsOf(po(s, over)).map((x) => x.state);
    expect(states(POStatus.PO_STATUS_DRAFT)).toEqual(["current", "todo", "todo", "todo", "todo"]);
    expect(states(POStatus.PO_STATUS_SENT)).toEqual(["done", "done", "current", "todo", "todo"]);
    expect(states(POStatus.PO_STATUS_RECEIVED)).toEqual(["done", "done", "done", "current", "todo"]);
    expect(states(POStatus.PO_STATUS_CLOSED, { outstanding: 0n })).toEqual(["done", "done", "done", "done", "done"]);

    // "Perlu tindakan" asks the server for needs_action; a status chip for its status.
    expect(requestOfQuick("action")).toEqual({ status: POStatus.PO_STATUS_UNSPECIFIED, needsAction: true });
    expect(requestOfQuick("partial")).toEqual({ status: POStatus.PO_STATUS_PARTIALLY_RECEIVED, needsAction: false });
    const counts = chipCounts({
      statusCounts: [
        { status: POStatus.PO_STATUS_DRAFT, count: 2n },
        { status: POStatus.PO_STATUS_CLOSED, count: 5n },
      ],
      needsActionCount: 3n,
    });
    expect(counts).toMatchObject({ action: 3, draft: 2, closed: 5, sent: 0 });

    // A bill past its due day says how late it is; a paid one is never late.
    expect(lateDays(po(POStatus.PO_STATUS_RECEIVED, { dueAt: "2026-12-10" }), "2026-12-15")).toBe(5);
    expect(lateDays(po(POStatus.PO_STATUS_RECEIVED, { dueAt: "2026-12-10", outstanding: 0n }), "2026-12-15")).toBe(0);
  });
});

describe("restock form", () => {
  it("the totals and the request match the server's line math @RESTOCK-13", () => {
    let f = addProduct(newForm("s1", "w1"), paracetamol, new Map());
    const key = f.lines[0]!.key;
    // 3 box at 40.000 with 10% per item off: 3 x (40.000 - 4.000) = 108.000
    f = setUnit(f, key, "box", new Map());
    f = setLine(f, key, { qty: "3", price: 40_000, discountMode: "PERCENT_ITEM", discount: 10 });
    expect(lineDiscount(f.lines[0]!)).toBe(12_000);
    f = { ...f, cartDiscount: 8_000, ppnEnabled: true, ppnRate: 11 };
    expect(totalsOf(f)).toEqual({ subtotal: 108_000, cartDiscount: 8_000, ppn: 11_000, total: 111_000 });

    const req = requestOf(f);
    expect(req.items[0]).toMatchObject({
      productId: "p1",
      productUnitId: "box",
      orderedQty: 3,
      packCostPrice: 40_000n,
      unitCostPrice: 400n,
      discountType: "PERCENT",
      discountPerItem: true,
      discountValue: 1000n, // basis points
      manufacturerId: "m1",
    });
    expect(req).toMatchObject({ cartDiscount: 8_000n, ppnEnabled: true, ppnRate: 11 });

    // A fixed discount on the whole line, and a cart discount above the subtotal is capped.
    const g = setLine(f, key, { discountMode: "FIXED", discount: 5_000 });
    expect(totalsOf({ ...g, cartDiscount: 999_999, ppnEnabled: false }).total).toBe(0);
    expect(totalsOf({ ...g, cartDiscount: null, ppnEnabled: false }).total).toBe(115_000);
  });

  it("checks the form before it is sent @RESTOCK-14", () => {
    const empty = checkForm(newForm());
    expect(empty).toMatchObject({ supplier: true, warehouse: true, noLines: true });
    expect(errorCount(empty)).toBe(3);

    let f = addProduct(newForm("s1", "w1"), paracetamol, new Map());
    const key = f.lines[0]!.key;
    f = setLine(f, key, { qty: "0", price: null, discountMode: "PERCENT", discount: 120 });
    expect(checkForm(f).lines[key]).toEqual({ qty: true, price: true, discount: true });

    f = setLine(f, key, { qty: "2", price: 0, discount: null });
    expect(errorCount(checkForm(f))).toBe(0); // a free sample is allowed

    expect(checkForm({ ...f, invoiceDate: "2026-12-10", dueAt: "2026-12-01" }).dueBeforeInvoice).toBe(true);
    expect(checkForm({ ...f, invoiceDate: "2026-12-10", dueAt: "2027-01-09" }).dueBeforeInvoice).toBeUndefined();
  });

  it("starts a price from the agreement, else the last buy, and marks one above the agreement @RESTOCK-15", () => {
    const agreed = new Map([["p1|box", 42_000]]);
    // A product the supplier agreed a price for starts in that unit, at it.
    expect(addProduct(newForm("s1", "w1"), paracetamol, agreed).lines[0]).toMatchObject({ unitId: "box", price: 42_000 });
    // No agreement: the base unit at the last buy (450 per tablet).
    let f = addProduct(newForm("s1", "w1"), paracetamol, new Map());
    const key = f.lines[0]!.key;
    expect(f.lines[0]).toMatchObject({ unitId: "tab", price: 450, qty: "1" });
    // Switching to box takes the agreed box price; strip scales the typed price.
    f = setUnit(f, key, "box", agreed);
    expect(f.lines[0]!.price).toBe(42_000);
    f = setUnit(f, key, "strip", agreed);
    expect(f.lines[0]!.price).toBe(4_200);
    f = setUnit(f, key, "box", agreed);
    expect(overAgreed(agreed, f.lines[0]!)).toBeNull();
    f = setLine(f, key, { price: 45_000 });
    expect(overAgreed(agreed, f.lines[0]!)).toBe(42_000);

    // Scanning the same product again adds one more.
    f = addProduct(f, paracetamol, agreed);
    expect(f.lines).toHaveLength(1);
    expect(f.lines[0]!.qty).toBe("2");

    // A new supplier's agreement replaces a price that came from the old one.
    const other = new Map([["p1|box", 41_000]]);
    const g = setSupplier(setLine(f, key, { price: 42_000 }), "s2", agreed, other);
    expect(g).toMatchObject({ supplierId: "s2" });
    expect(g.lines[0]!.price).toBe(41_000);
  });

  it("restock suggestions fill up to twice the low-stock threshold @RESTOCK-16", () => {
    const low = [
      { ...paracetamol, readyStock: 3n, onOrderStock: 0n },
      { ...paracetamol, id: "p2", sku: "AMX", readyStock: 5n, onOrderStock: 20n }, // already ordered enough
      { ...paracetamol, id: "p3", sku: "VIT", readyStock: 0n, onOrderStock: 4n },
    ];
    const s = suggestionsOf(low, 10);
    expect(s.map((x) => [x.product.id, x.baseQty])).toEqual([
      ["p1", 17],
      ["p3", 16],
    ]);
    // A product already on the form is left alone; a new line orders whole base units.
    let f = addProduct(newForm("s1", "w1"), paracetamol, new Map());
    f = fillSuggestions(f, s, new Map());
    expect(f.lines.map((l) => [l.productId, l.qty])).toEqual([
      ["p1", "1"],
      ["p3", "16"],
    ]);
  });

  it("edit keeps the draft as it is; duplicate starts a new order without the invoice @RESTOCK-17", () => {
    const order = {
      supplierId: "s1",
      warehouseId: "w1",
      invoiceNo: "INV-9",
      invoiceDate: "2026-12-01",
      dueAt: "2026-12-31",
      note: "urgent",
      cartDiscount: 5_000n,
      ppnEnabled: true,
      ppnRate: 11,
      items: [
        create(PurchaseOrderItemSchema, {
          productId: "p1",
          productName: "Paracetamol 500",
          productUnitId: "box",
          orderedQty: 300,
          unitFactor: 100n,
          unitCostPrice: 400n,
          packCostPrice: 40_000n,
          discountType: "PERCENT",
          discountValue: 1250n,
          discountPerItem: false,
          manufacturerId: "m2",
        }),
      ],
    };
    const products = new Map([["p1", paracetamol]]);
    const edit = formOf(order, products, false);
    expect(edit).toMatchObject({ invoiceNo: "INV-9", dueAt: "2026-12-31", cartDiscount: 5_000, ppnEnabled: true });
    expect(edit.lines[0]).toMatchObject({ unitId: "box", qty: "3", price: 40_000, discountMode: "PERCENT", discount: 12.5, manufacturerId: "m2" });
    // Sent back unchanged, the request is the same order.
    expect(requestOf(edit).items[0]).toMatchObject({ orderedQty: 3, packCostPrice: 40_000n, discountValue: 1250n });

    const copy = formOf(order, products, true);
    expect(copy).toMatchObject({ invoiceNo: "", invoiceDate: "", dueAt: "", note: "" });
    expect(copy.lines).toHaveLength(1);
  });
});

describe("receive goods", () => {
  const items = [
    { id: "i1", productId: "p1", productName: "Paracetamol", productUnitId: "box", unitName: "box", unitFactor: 100n, orderedQty: 500, receivedQty: 200 },
    { id: "i2", productId: "p2", productName: "Kasa", productUnitId: "pcs", unitName: "pcs", unitFactor: 1n, orderedQty: 10, receivedQty: 10 },
    { id: "i3", productId: "p3", productName: "Amoxicillin", productUnitId: "strip", unitName: "strip", unitFactor: 10n, orderedQty: 50, receivedQty: 0 },
  ];

  it("prefills what is left, reads pack expiry and checks the lines @RESTOCK-18", () => {
    expect(parseExpiry("0327")).toBe("2027-03-31");
    expect(parseExpiry("03/27")).toBe("2027-03-31");
    expect(parseExpiry("050327")).toBe("2027-03-05");
    expect(parseExpiry("31/02/2027")).toBeNull();

    const rules = new Map([
      ["p1", { mode: "months" as const, months: 24, prescription: false }],
      ["p3", { mode: "months" as const, months: 24, prescription: true }],
    ]);
    const f = startReceive(items, rules, "2026-12-15", true);
    // The fully received line is left out; quantities are in the line's unit.
    expect(f.lines.map((l) => [l.itemId, l.left, l.qty])).toEqual([
      ["i1", 3, "3"],
      ["i3", 5, "5"],
    ]);
    // A default expiry is prefilled, except for a prescription medicine in a pharmacy.
    expect(f.lines[0]).toMatchObject({ kind: "default", expiry: "31/12/2028" });
    expect(f.lines[1]).toMatchObject({ kind: "typed", expiry: "" });
    expect(defaultExpiry({ mode: "none", months: 0, prescription: false }, "2026-12-15", true)).toEqual({ kind: "none", expiry: "" });

    // The prescription line needs its expiry from the pack.
    let e = checkReceive(f, "2026-12-15", true);
    expect(e.lines.i3).toEqual({ expiry: "required" });

    // An expired lot: refused in a pharmacy, allowed (warned) in retail.
    const past = { ...f, lines: [f.lines[0]!, { ...f.lines[1]!, expiry: "1126" }] };
    expect(checkReceive(past, "2026-12-15", true).lines.i3).toEqual({ expiry: "past" });
    expect(hasErrors(checkReceive(past, "2026-12-15", false))).toBe(false);

    // More than is left, or nothing at all, is refused.
    e = checkReceive({ ...f, lines: [{ ...f.lines[0]!, qty: "4" }] }, "2026-12-15", true);
    expect(e.lines.i1).toEqual({ qty: true });
    e = checkReceive({ ...f, lines: f.lines.map((l) => ({ ...l, qty: "0" })) }, "2026-12-15", true);
    expect(e.none).toBe(true);

    // Only the lines that came in are sent, in their unit, with the expiry's source.
    const ok = { ...f, invoiceNo: " FK-1 ", lines: [f.lines[0]!, { ...f.lines[1]!, qty: "0" }] };
    const req = receiveRequest("po1", ok);
    expect(req).toMatchObject({ purchaseOrderId: "po1", receivedAt: "2026-12-15", invoiceNo: "FK-1" });
    expect(req.lines).toEqual([
      { purchaseOrderItemId: "i1", qty: 3, productUnitId: "box", batchNumber: "", expiryDate: "2028-12-31", expirySource: 2 },
    ]);
  });
});

describe("receive goods in another unit", () => {
  // Paracetamol in tablet, strip of 10, box of 100; ordered 2 box (200 tablets).
  const prod = {
    unit: "tablet",
    units: [
      { id: "tab", name: "tablet", factor: 1n, isBase: true, active: true, purchasable: true },
      { id: "strip", name: "strip", factor: 10n, isBase: false, active: true, purchasable: true },
      { id: "box", name: "box", factor: 100n, isBase: false, active: true, purchasable: false }, // no longer bought
      { id: "old", name: "dus", factor: 50n, isBase: false, active: false, purchasable: true }, // archived
    ],
  };
  const item = (receivedQty: number) => ({
    id: "i1",
    productId: "p1",
    productName: "Paracetamol",
    productUnitId: "box",
    unitName: "box",
    unitFactor: 100n,
    orderedQty: 200,
    receivedQty,
  });
  const products = new Map([["p1", prod]]);
  const noRules = new Map();

  it("offers the bought units plus the line's own, shows what is left exactly and refuses too much @RESTOCK-33", () => {
    const f = startReceive([item(0)], noRules, "2026-12-15", false, products);
    const l = f.lines[0]!;
    // The order line's unit stays offered though it is no longer bought; an
    // archived unit is not. Largest first.
    expect(l.units.map((u) => u.id)).toEqual(["box", "strip", "tab"]);
    expect(l).toMatchObject({ unitId: "box", left: 2, qty: "2", baseUnit: "tablet" });

    // Switching keeps the amount when it is whole units: 2 box = 20 strip.
    const strips = { ...chooseUnit(l, "strip"), expiry: "0330" };
    expect(strips).toMatchObject({ unitId: "strip", unitName: "strip", factor: 10, left: 20, qty: "20" });
    expect(baseOf({ ...strips, qty: "5" })).toBe(50);

    // Over-receiving in the new unit is refused before the server does.
    const tooMuch = { ...f, lines: [{ ...strips, qty: "21" }] };
    expect(checkReceive(tooMuch, "2026-12-15", false).lines.i1).toEqual({ qty: true });
    expect(hasErrors(checkReceive({ ...f, lines: [{ ...strips, qty: "20" }] }, "2026-12-15", false))).toBe(false);

    // The request carries the chosen unit and the quantity in it.
    expect(receiveRequest("po1", { ...f, lines: [{ ...strips, qty: "5" }] }).lines[0]).toMatchObject({ qty: 5, productUnitId: "strip" });

    // A typed amount that is not whole units of the new one is not rounded.
    expect(chooseUnit({ ...strips, qty: "5" }, "box").qty).toBe("");
  });

  it("writes what is left down to the base unit and starts in a unit that holds it @RESTOCK-33", () => {
    // 5 strip + 3 tablet came before: 147 tablets are left.
    const f = startReceive([item(53)], noRules, "2026-12-15", false, products);
    const l = f.lines[0]!;
    expect(l).toMatchObject({ unitId: "tab", left: 147, qty: "147" });
    const asBox = chooseUnit(l, "box");
    expect(mixedQty(asBox.leftBase, asBox)).toEqual([
      { n: 1, unit: "box" },
      { n: 4, unit: "strip" },
      { n: 7, unit: "tablet" },
    ]);
    expect(mixedQty(asBox.beforeBase, asBox)).toEqual([
      { n: 5, unit: "strip" },
      { n: 3, unit: "tablet" },
    ]);
    expect(asBox.left).toBe(1);
    // A line with only its own unit known (product gone): no picker.
    expect(startReceive([item(0)], noRules, "2026-12-15", false).lines[0]!.units).toHaveLength(1);
  });
});

describe("return goods", () => {
  it("offers the lots still in stock, up to what is left @RESTOCK-19", () => {
    const receipts = [
      {
        receiptNo: "RCV-1",
        voidedAt: 0n,
        items: [
          { id: "r1", productId: "p1", batchNumber: "B1", expiryDate: "2028-01-31", unitName: "box", unitFactor: 100n, returnableQty: 250n, unitCostPrice: 400n },
          { id: "r2", productId: "p2", batchNumber: "B2", expiryDate: "2028-01-31", unitName: "pcs", unitFactor: 1n, returnableQty: 0n, unitCostPrice: 900n },
        ],
      },
      {
        receiptNo: "RCV-2",
        voidedAt: 1n, // cancelled: nothing to return
        items: [{ id: "r3", productId: "p1", batchNumber: "B3", expiryDate: "2028-01-31", unitName: "box", unitFactor: 100n, returnableQty: 100n, unitCostPrice: 400n }],
      },
    ];
    const f = startReturn(receipts, "2026-12-15");
    expect(f.lines.map((l) => [l.receiptItemId, l.max])).toEqual([["r1", 2]]);

    let e = checkReturn(f, "2026-12-15");
    expect(e).toMatchObject({ reason: true, none: true });

    const g = { ...f, reason: "rusak", lines: [{ ...f.lines[0]!, qty: "3" }] };
    expect(checkReturn(g, "2026-12-15").lines.r1).toBe(true);

    const ok = { ...g, lines: [{ ...g.lines[0]!, qty: "2" }] };
    e = checkReturn(ok, "2026-12-15");
    expect(hasReturnErrors(e)).toBe(false);
    expect(returnValue(ok)).toBe(80_000);
    expect(returnRequestOf("po1", ok)).toEqual({
      purchaseOrderId: "po1",
      returnedAt: "2026-12-15",
      reason: "rusak",
      note: "",
      lines: [{ purchaseReceiptItemId: "r1", qty: 2 }],
    });
  });
});

describe("list period", () => {
  it("the period narrows the history; Perlu tindakan ignores it @RESTOCK-20", () => {
    const now = new Date(2026, 0, 20); // 20 Jan 2026
    const sec = (y: number, m: number) => BigInt(new Date(y, m - 1, 1).getTime() / 1000);
    expect(periodWindow("month", now)).toEqual({ fromUnix: sec(2026, 1), toUnix: sec(2026, 2) });
    expect(periodWindow("last", now)).toEqual({ fromUnix: sec(2025, 12), toUnix: sec(2026, 1) });
    expect(periodWindow("year", now)).toEqual({ fromUnix: sec(2026, 1), toUnix: sec(2027, 1) });
    expect(periodWindow("all", now)).toEqual({ fromUnix: 0n, toUnix: 0n });
    expect(listWindow("month", true, now)).toEqual({ fromUnix: 0n, toUnix: 0n });
  });
});
