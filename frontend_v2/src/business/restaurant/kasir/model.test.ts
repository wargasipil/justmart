import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { ProductSchema } from "@gen/inventory_iface/v1/product_pb";
import { OrderType, SaleItemSchema, TenderMethod } from "@gen/pos_iface/v1/sale_pb";

import { ALL, changeOf, filterMenu, inBill, inSellWindow, kindOf, menuChips, nextKind, OTHER, orderTypeOf, payProblem, sellable, tenderOf, tileState } from "./model";

const p = (init: MessageInitShape<typeof ProductSchema> = {}) => create(ProductSchema, { name: "Es Kopi Susu", sku: "KP-1", ...init });
// A Friday at 10:30 shop-local.
const friday = new Date(2026, 11, 18, 10, 30);

describe("Kasir resto", () => {
  it("says Habis, Sisa N, short or nothing on a tile, the strongest first @RESTO-68", () => {
    expect(tileState(p({ soldOut: true, hasRecipe: true }), { portions: 30, now: friday })).toEqual({ kind: "soldOut" });
    expect(tileState(p({ hasRecipe: true, sellFrom: "17:00" }), { portions: 30, now: friday })).toEqual({ kind: "notNow" });
    expect(tileState(p({ hasRecipe: true }), { portions: 3, now: friday })).toEqual({ kind: "few", left: 3 });
    expect(tileState(p({ hasRecipe: true }), { portions: 6, now: friday })).toEqual({ kind: "ok" });
    // A dish whose ingredients make none still sells (stock goes minus).
    const short = tileState(p({ hasRecipe: true }), { portions: 0, now: friday });
    expect(short).toEqual({ kind: "short" });
    expect(sellable(short)).toBe(true);
    // A plain item (bought in) runs out like any stock.
    expect(tileState(p(), { stock: 0, now: friday })).toEqual({ kind: "soldOut" });
    expect(tileState(p(), { stock: 2, now: friday })).toEqual({ kind: "few", left: 2 });
    expect(sellable({ kind: "notNow" })).toBe(false);
  });

  it("reads the sell window as the server does @RESTO-68", () => {
    expect(inSellWindow(p(), friday)).toBe(true);
    expect(inSellWindow(p({ sellDays: 1 << 4 }), friday)).toBe(true); // Friday
    expect(inSellWindow(p({ sellDays: 1 << 5 }), friday)).toBe(false); // Saturday only
    expect(inSellWindow(p({ sellFrom: "10:00", sellUntil: "10:30" }), friday)).toBe(false); // end exclusive
    expect(inSellWindow(p({ sellFrom: "22:00", sellUntil: "11:00" }), friday)).toBe(true); // past midnight
    expect(inSellWindow(p({ sellUntil: "09:00" }), friday)).toBe(false);
  });

  it("counts the chips and filters by chip and search @RESTO-68", () => {
    const menu = [p({ name: "Es Kopi Susu", categoryId: "kopi" }), p({ name: "Americano", sku: "KP-2", categoryId: "kopi" }), p({ name: "Nasi Goreng", sku: "MK-1", categoryId: "makan" }), p({ name: "Air", sku: "X", categoryId: "" })];
    const cats = [{ id: "makan", name: "Makanan" }, { id: "kopi", name: "Kopi" }, { id: "paket", name: "Paket" }];
    expect(menuChips(menu, cats, "Semua", "Lainnya").map((c) => [c.value, c.count])).toEqual([[ALL, 4], ["makan", 1], ["kopi", 2], [OTHER, 1]]);
    const known = new Set(cats.map((c) => c.id));
    expect(filterMenu(menu, "kopi", "", known).map((x) => x.name)).toEqual(["Es Kopi Susu", "Americano"]);
    expect(filterMenu(menu, ALL, "kopi su", known).map((x) => x.name)).toEqual(["Es Kopi Susu"]);
    expect(filterMenu(menu, ALL, "mk-1", known).map((x) => x.name)).toEqual(["Nasi Goreng"]);
    expect(filterMenu(menu, OTHER, "", known).map((x) => x.name)).toEqual(["Air"]);
  });

  it("counts each dish already in the bill @RESTO-68", () => {
    const items = [create(SaleItemSchema, { productId: "a", qty: 2 }), create(SaleItemSchema, { productId: "b", qty: 1 }), create(SaleItemSchema, { productId: "a", qty: 1 })];
    expect(inBill({ items })).toEqual(new Map([["a", 3], ["b", 1]]));
    expect(inBill(null).size).toBe(0);
  });

  it("steps the order types and maps them to the wire @RESTO-68", () => {
    expect(kindOf(OrderType.UNSPECIFIED)).toBe("dineIn");
    expect(kindOf(OrderType.OJOL)).toBe("ojol");
    expect(nextKind("dineIn")).toBe("takeaway");
    expect(nextKind("ojol")).toBe("dineIn");
    expect(orderTypeOf("takeaway")).toBe(OrderType.TAKEAWAY);
  });

  it("pays with one method: cash needs the total handed over @RESTO-68", () => {
    expect(payProblem(115_500, 0, "cash", 200_000)).toBe("empty");
    expect(payProblem(115_500, 4, "cash", null)).toBe("short");
    expect(payProblem(115_500, 4, "cash", 100_000)).toBe("short");
    expect(payProblem(115_500, 4, "cash", 120_000)).toBeNull();
    expect(payProblem(115_500, 4, "qris", null)).toBeNull();
    expect(changeOf(115_500, "cash", 120_000)).toBe(4_500);
    expect(changeOf(115_500, "card", 120_000)).toBeNull();
    expect(tenderOf(115_500, "cash", 120_000)).toEqual({ method: TenderMethod.CASH, amount: 115_500n, received: 120_000n });
    expect(tenderOf(115_500, "qris", 120_000)).toEqual({ method: TenderMethod.QRIS, amount: 115_500n, received: 0n });
  });
});
