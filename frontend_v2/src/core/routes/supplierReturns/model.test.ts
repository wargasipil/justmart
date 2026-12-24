import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import {
  PurchaseReturnItemSchema,
  PurchaseReturnSchema,
  ReturnMoneyForm,
  ReturnReason,
  ReturnSettleKind,
  SupplierReturnStatus,
} from "@gen/purchasing_iface/v1/return_pb";

import {
  addLine,
  type BatchLike,
  checkForm,
  checkSettle,
  createRequestOf,
  creditMax,
  fitsSupplier,
  formValue,
  hasErrors,
  hasSettleErrors,
  lineOf,
  lineOutcome,
  noStartText,
  payPlan,
  type ReturnForm,
  setLine,
  settleRequestOf,
  settleTotals,
  startPay,
  startSettle,
  statusView,
  sendDayError,
  stockText,
  supplierOf,
  trackSteps,
  expiryFromPack,
} from "./model";

// Retur ke pemasok screens (card RT2): the form, Selesaikan and Bayar with
// the supplier's credit, as pure rules.

const units = [
  { id: "u-tab", name: "tablet", factor: 1n, isBase: true, active: true },
  { id: "u-strip", name: "strip", factor: 10n, isBase: false, active: true },
  { id: "u-box", name: "box", factor: 100n, isBase: false, active: true },
];
const lot = (over: Partial<BatchLike> = {}): BatchLike => ({
  id: "b1",
  productId: "p1",
  supplierId: "s1",
  batchNumber: "B-1",
  expiryDate: "2027-01-31",
  costPrice: 300n,
  currentQuantity: 240n,
  heldQty: 0n,
  units,
  ...over,
});
const today = "2026-12-24";
const empty: ReturnForm = {
  supplierId: "",
  warehouseId: "w1",
  returnedAt: today,
  note: "",
  poId: "",
  lines: [],
};

describe("the return form", () => {
  it("starts a line on everything free in whole packs, values it at the lot's cost, and checks qty and reason @RET-26", () => {
    const l = lineOf(lot({ heldQty: 0n }), { productName: "Amoxicillin", sku: "AMX" }, today);
    // 240 tablets = 2 box + 4 strip: the line starts on 2 box.
    expect(l.unitId).toBe("u-box");
    expect(l.qty).toBe("2");
    expect(l.reason).toBe(ReturnReason.UNSPECIFIED);
    expect(stockText(240, units)).toBe("2 box + 4 strip");
    let f = addLine(empty, l);
    expect(f.supplierId).toBe("s1");
    expect(formValue(f)).toBe(200n * 300n);
    // no reason yet
    expect(checkForm(f).lines.b1).toEqual({ reason: true });
    f = setLine(f, "b1", {
      reason: ReturnReason.DAMAGED,
      unitId: "u-strip",
      qty: "25",
    });
    // 25 strip = 250 tablets, only 240 free
    expect(checkForm(f).lines.b1).toEqual({ qty: "max" });
    f = setLine(f, "b1", { qty: "24", note: " bocor " });
    expect(hasErrors(checkForm(f))).toBe(false);
    const req = createRequestOf(f);
    expect(req.lines?.[0]).toMatchObject({
      batchId: "b1",
      qty: 24,
      productUnitId: "u-strip",
      reason: ReturnReason.DAMAGED,
      note: "bocor",
    });
    // what a Disiapkan return already holds is not free
    const held = lineOf(lot({ heldQty: 200n }), { productName: "A", sku: "A" }, today);
    expect(held.free).toBe(40);
    expect(held.unitId).toBe("u-strip");
    expect(held.qty).toBe("4");
    // an expired lot starts on Kedaluwarsa
    expect(lineOf(lot({ expiryDate: "2026-01-31" }), { productName: "A", sku: "A" }, today).reason).toBe(ReturnReason.EXPIRED);
    expect(hasErrors(checkForm(empty))).toBe(true);
  });

  it("keeps one supplier per return; lots with no supplier join any @RET-27", () => {
    expect(supplierOf([{ supplierId: "s1" }, { supplierId: "" }])).toEqual({
      kind: "one",
      supplierId: "s1",
    });
    expect(supplierOf([{ supplierId: "s1" }, { supplierId: "s2" }])).toEqual({
      kind: "many",
      count: 2,
    });
    expect(supplierOf([{ supplierId: "" }])).toEqual({ kind: "none" });
    expect(fitsSupplier("", "s1")).toBe(true);
    expect(fitsSupplier("s2", "s1")).toBe(false);
    // a no-supplier lot first leaves the supplier to pick; the next lot names it
    let f = addLine(empty, lineOf(lot({ id: "b0", supplierId: "" }), { productName: "A", sku: "A" }, today));
    expect(f.supplierId).toBe("");
    expect(checkForm(f).supplier).toBe(true);
    f = addLine(f, lineOf(lot({ id: "b2" }), { productName: "B", sku: "B" }, today));
    expect(f.supplierId).toBe("s1");
    // the same lot twice is one line
    expect(addLine(f, lineOf(lot({ id: "b2" }), { productName: "B", sku: "B" }, today)).lines).toHaveLength(2);
  });
});

const item = (over: object = {}) =>
  create(PurchaseReturnItemSchema, {
    id: "i1",
    productId: "p1",
    qty: 30,
    unitCostPrice: 300n,
    valueAmount: 9000n,
    unitName: "strip",
    unitFactor: 10n,
    ...over,
  });

describe("Selesaikan", () => {
  it("values a replacement and money, books the gap as a loss and asks one money form @RET-28", () => {
    const items = [item(), item({ id: "i2", productId: "p2", valueAmount: 6000n }), item({ id: "i3", settleKind: ReturnSettleKind.MONEY })];
    const s0 = startSettle(items, today);
    // settled lines are not offered again
    expect(s0.lines.map((l) => l.itemId)).toEqual(["i1", "i2"]);
    expect(checkSettle(s0, items).nothing).toBe(true);
    // same product: 2 strip replaced of 3 -> worth 6000, loss 3000
    const strips = [
      { id: "u-strip", name: "strip", factor: 10n, isBase: false },
      { id: "u-tab", name: "tablet", factor: 1n, isBase: true },
    ];
    let s = {
      ...s0,
      lines: s0.lines.map((l) =>
        l.itemId === "i1"
          ? {
              ...l,
              choice: "replace" as const,
              qty: "2",
              unitId: "u-strip",
              productUnits: strips,
              batchNumber: "N-1",
              expiry: "2028-11-30",
            }
          : l,
      ),
    };
    expect(lineOutcome(s.lines[0]!, items[0]!)).toEqual({
      settled: 6000n,
      loss: 3000n,
      money: 0n,
      replaced: 6000n,
    });
    // money 5000 of 6000 agreed -> loss 1000; a money line asks the form
    s = {
      ...s,
      lines: s.lines.map((l) => (l.itemId === "i2" ? { ...l, choice: "money" as const, agreed: 5000 } : l)),
    };
    expect(checkSettle(s, items).moneyForm).toBe(true);
    s = { ...s, moneyForm: ReturnMoneyForm.REFUND };
    expect(checkSettle(s, items).account).toBe(true);
    s = { ...s, moneyForm: ReturnMoneyForm.BILL };
    expect(checkSettle(s, items).po).toBe(true);
    s = { ...s, moneyForm: ReturnMoneyForm.CREDIT };
    expect(hasSettleErrors(checkSettle(s, items))).toBe(false);
    const tot = settleTotals(s, items);
    expect(tot).toMatchObject({
      money: 5000n,
      replaced: 6000n,
      loss: 4000n,
      closing: 2,
      allClosed: true,
    });
    const req = settleRequestOf("r1", s, items, 1n);
    expect(req.moneyForm).toBe(ReturnMoneyForm.CREDIT);
    expect(req.lines).toEqual([
      {
        itemId: "i1",
        kind: ReturnSettleKind.REPLACE,
        replacementProductId: "",
        qty: 2,
        productUnitId: "u-strip",
        batchNumber: "N-1",
        expiryDate: "2028-11-30",
        valueAmount: 0n,
      },
      { itemId: "i2", kind: ReturnSettleKind.MONEY, valueAmount: 5000n },
    ]);
    // another product: the agreed value, at most the line's value
    const other = {
      ...s.lines[0]!,
      productId: "p9",
      productUnits: [{ id: "u9", name: "box", factor: 10n, isBase: false }],
      unitId: "u9",
      qty: "1",
      value: 9500,
    };
    expect(checkSettle({ ...s, lines: [other] }, items).lines.i1).toEqual({
      value: "max",
    });
    expect(lineOutcome({ ...other, value: 7000 }, items[0]!)).toEqual({
      settled: 7000n,
      loss: 2000n,
      money: 0n,
      replaced: 7000n,
    });
    // Nanti leaves a line open; a money form is not sent with goods only
    const goodsOnly = {
      ...s0,
      lines: [s.lines[0]!, s0.lines[1]!],
      moneyForm: ReturnMoneyForm.CREDIT,
    };
    expect(settleRequestOf("r1", goodsOnly, items, 1n).moneyForm).toBe(ReturnMoneyForm.UNSPECIFIED);
    expect(settleTotals(goodsOnly, items).allClosed).toBe(false);
    expect(expiryFromPack("11/2028")).toBe("2028-11-30");
    expect(expiryFromPack("0227")).toBe("2027-02-28");
    expect(expiryFromPack("13/2028")).toBe("");
  });
});

describe("Bayar with the supplier's credit", () => {
  it("starts on as much credit as the bill allows and pays the rest from the account @RET-29", () => {
    expect(creditMax(63000n, 2400000n)).toBe(63000);
    expect(creditMax(5000n, 3000n)).toBe(3000);
    expect(startPay(63000n, 2400000n)).toEqual({
      useCredit: true,
      credit: 63000,
      fromAccount: 2337000,
    });
    expect(startPay(0n, 2400000n)).toEqual({
      useCredit: false,
      credit: 0,
      fromAccount: 2400000,
    });
    expect(payPlan(true, 63000, 2337000)).toEqual({
      credit: 63000,
      fromAccount: 2337000,
      total: 2400000,
    });
    // switched off: the credit is not sent
    expect(payPlan(false, 63000, 2400000)).toEqual({
      credit: 0,
      fromAccount: 2400000,
      total: 2400000,
    });
  });
});

describe("status", () => {
  it("reads Dikirim amber, red once 14 days overdue, n/m once partly settled; the track follows @RET-30", () => {
    const r = (over: object) =>
      create(PurchaseReturnSchema, {
        status: SupplierReturnStatus.SENT,
        lineCount: 3,
        openLineCount: 3,
        ...over,
      });
    expect(statusView(r({}))).toMatchObject({ tone: "warning", word: "sent" });
    expect(statusView(r({ openLineCount: 2 }))).toMatchObject({
      tone: "warning",
      word: "sentPart",
      done: 1,
      all: 3,
    });
    expect(statusView(r({ overdue: true, daysSinceSent: 17 }))).toMatchObject({
      tone: "failed",
      word: "sentDays",
      days: 17,
    });
    expect(statusView(r({ status: SupplierReturnStatus.PREPARED }))).toMatchObject({ tone: "info", word: "prepared" });
    expect(statusView(r({ status: SupplierReturnStatus.CANCELLED }))).toMatchObject({ word: "cancelled" });
    expect(trackSteps(r({})).map((s) => s.state)).toEqual(["done", "done", "current"]);
    expect(trackSteps(r({ status: SupplierReturnStatus.PREPARED })).map((s) => s.state)).toEqual(["current", "todo", "todo"]);
    expect(trackSteps(r({ status: SupplierReturnStatus.DONE, openLineCount: 0 })).map((s) => s.state)).toEqual(["done", "done", "done"]);
    expect(trackSteps(r({ status: SupplierReturnStatus.CANCELLED })).map((s) => s.key)).toEqual(["prepared", "cancelled"]);
  });
});

describe("Kirim and the empty form (card RF1)", () => {
  it("Kirim takes a past date, never a future one or one inside closed books @RET-38", () => {
    expect(sendDayError("2026-12-20", "2026-12-24", "")).toBeNull();
    expect(sendDayError("2026-12-24", "2026-12-24", "2026-11-30")).toBeNull();
    expect(sendDayError("2026-12-25", "2026-12-24", "")).toBe("future");
    expect(sendDayError("2026-11-30", "2026-12-24", "2026-11-30")).toBe("closed");
    expect(sendDayError("2026-11-02", "2026-12-24", "2026-11-30")).toBe("closed");
  });

  it("Retur barang from an order with nothing left says so for that order @RET-39", () => {
    expect(noStartText("po1", "PO-2026-0007")).toEqual({ key: "noStartPo", back: "po", no: "PO-2026-0007" });
    expect(noStartText("", "")).toEqual({ key: "noStart", back: "batches" });
  });
});
