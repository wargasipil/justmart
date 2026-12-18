import { describe, expect, it } from "vitest";

import { ExpirySource } from "@gen/inventory_iface/v1/batch_pb";

import { OUTSIDE_ACCOUNT } from "../cashBank/model";
import { accountIdOf, accountMissing, payAccountRule } from "../suppliers/model/payAccount";
import { deliveryLines, netUnitCost, returnLines } from "./model/doc";
import { dropPo, keepPo, keptPo } from "./model/draft";
import { type FormLine, lineBaseCost, newForm } from "./model/lines";

const items = [
  { id: "i1", productId: "p1", productName: "Paracetamol", productSku: "PCT" },
  { id: "i2", productId: "p2", productName: "Vitamin C", productSku: "VTC" },
];

const lot = (over: Partial<Parameters<typeof deliveryLines>[1][number]> = {}) => ({
  id: "r1",
  purchaseOrderItemId: "i1",
  productId: "p1",
  qty: 60,
  unitName: "box",
  unitFactor: 30n,
  batchNumber: "B01",
  expiryDate: "2027-03-31",
  expirySource: ExpirySource.ENTERED,
  ...over,
});

class MemStore implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe("restock document", () => {
  it("lists what each delivery and return brought, in the unit it came in, with batch and expiry @RESTOCK-24", () => {
    const got = deliveryLines(items, [
      lot({ id: "r2", purchaseOrderItemId: "i2", productId: "p2", qty: 5, unitName: "botol", unitFactor: 1n, batchNumber: "", expirySource: ExpirySource.NONE, expiryDate: "2099-12-31" }),
      lot(),
    ]);
    // In the order's line order; 60 tablets = 2 box; a no-expiry lot has no date.
    expect(got).toEqual([
      { key: "r1", name: "Paracetamol", sku: "PCT", qty: 2, unit: "box", batch: "B01", expiry: "2027-03-31" },
      { key: "r2", name: "Vitamin C", sku: "VTC", qty: 5, unit: "botol", batch: "", expiry: "" },
    ]);
    const back = returnLines(items, [lot()], [
      { id: "x1", purchaseReceiptItemId: "r1", purchaseOrderItemId: "i1", productId: "p1", qty: 30, unitName: "box", unitFactor: 30n },
    ]);
    expect(back).toEqual([{ key: "x1", name: "Paracetamol", sku: "PCT", qty: 1, unit: "box", batch: "B01", expiry: "2027-03-31" }]);
  });

  it("works out the cost per base unit the way the server does @RESTOCK-25", () => {
    // 3 box x 30 at 65 000, 10% off: net 175 500 over 90 tablets = 1 950.
    expect(netUnitCost(175_500, 90, 0)).toBe(1950);
    // With PPN 11%: 175 500 x 1.11 / 90 = 2 164.5 -> 2 165 (half up, once).
    expect(netUnitCost(175_500, 90, 11)).toBe(2165);
    // No quantity yet: the per-base price itself, with PPN.
    expect(netUnitCost(0, 0, 11, 1000)).toBe(1110);
    const line: FormLine = {
      key: 1,
      productId: "p1",
      name: "Paracetamol",
      sku: "PCT",
      units: [
        { id: "u1", name: "tablet", factor: 1 },
        { id: "u30", name: "box", factor: 30 },
      ],
      unitId: "u30",
      qty: "3",
      price: 65_000,
      discountMode: "PERCENT",
      discount: 10,
      manufacturerId: "",
      makers: [],
      stock: 0,
      onOrder: 0,
      baseUnit: "tablet",
    };
    expect(lineBaseCost(line, 0)).toBe(1950);
    expect(lineBaseCost(line, 11)).toBe(2165);
    expect(lineBaseCost({ ...line, price: null }, 0)).toBeNull();
    expect(lineBaseCost({ ...line, qty: "" , discount: null }, 0)).toBe(2167); // 65 000 / 30
  });

  it("keeps an unfinished new order per user, offers it back and forgets it @RESTOCK-26", () => {
    const store = new MemStore();
    const empty = newForm("", "wh1");
    // A form with only the warehouse is not worth keeping.
    keepPo(store, "u1", empty, 1000);
    expect(keptPo(store, "u1")).toBeNull();
    const typed = { ...newForm("sup1", "wh1"), invoiceNo: "F-77" };
    keepPo(store, "u1", typed, 2000);
    expect(keptPo(store, "u1")).toEqual({ savedAt: 2000, form: typed });
    // Another user on the same PC does not see it.
    expect(keptPo(store, "u2")).toBeNull();
    // Emptying the form removes it; a broken entry is dropped, not kept.
    keepPo(store, "u1", empty);
    expect(keptPo(store, "u1")).toBeNull();
    store.setItem("justmart_v2_restock_draft:u1", "{broken");
    expect(keptPo(store, "u1")).toBeNull();
    expect(store.getItem("justmart_v2_restock_draft:u1")).toBeNull();
    keepPo(store, "u1", typed);
    dropPo(store, "u1");
    expect(keptPo(store, "u1")).toBeNull();
  });

  it("asks which account pays; only the owner may pay outside them @RESTOCK-28", () => {
    // No account yet: nothing to choose, paid without one.
    const none = payAccountRule(0, false);
    expect(none).toEqual({ required: false, outside: false });
    expect(accountMissing(none, null)).toBe(false);
    // Accounts exist: an admin must pick one, the owner may pick "outside".
    const admin = payAccountRule(2, false);
    expect(accountMissing(admin, null)).toBe(true);
    expect(accountMissing(admin, OUTSIDE_ACCOUNT)).toBe(true);
    expect(accountMissing(admin, "acc1")).toBe(false);
    const owner = payAccountRule(2, true);
    expect(owner.outside).toBe(true);
    expect(accountMissing(owner, OUTSIDE_ACCOUNT)).toBe(false);
    expect(accountMissing(owner, null)).toBe(true);
    // "Outside" goes to the server as no account.
    expect(accountIdOf(OUTSIDE_ACCOUNT)).toBe("");
    expect(accountIdOf("acc1")).toBe("acc1");
    expect(accountIdOf(null)).toBe("");
  });
});
