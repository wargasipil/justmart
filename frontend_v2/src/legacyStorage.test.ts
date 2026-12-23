// v2.0.0 serves this app at "/" and the old frontend at /lama on the SAME
// origin, so both read and write the same localStorage keys. A cashier may move
// between them mid-shift: what one writes, the other must read without a crash
// and without losing the cart. These tests drive the OLD app's real writers and
// readers (imported from ../frontend) against this app's, both ways.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as oldPos from "../../frontend/src/lib/posStorage";
import * as oldPrinter from "../../frontend/src/lib/printerTarget";
import { decodePrinter, encodePrinter, printRequest, savePrinter } from "./core/lib/printer";
import { keepOpenCart, keptCartFits, saveResepRoundTrip, takeResepRoundTrip } from "./core/lib/posStorage";
import { create } from "@bufbuild/protobuf";
import { ProductUnitSchema } from "@gen/inventory_iface/v1/product_pb";
import { saveRestockDraft } from "../../frontend/src/lib/restockDraft";
import { adoptOldDraft, keepPo, keptPo, oldDraftForm } from "./core/routes/purchasing/model/draft";
import { newForm } from "./core/routes/purchasing/model/lines";

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

describe("storage shared with the old screens at /lama", () => {
  let store: ReturnType<typeof fakeStorage>;
  beforeEach(() => {
    store = fakeStorage();
    vi.stubGlobal("localStorage", store);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("an open cart kept by one app is taken back by the other, both ways @SHIP-4", () => {
    // v2 -> old
    keepOpenCart("sale-v2");
    expect(oldPos.takeResepRoundTrip()).toEqual({ saleId: "sale-v2", deferred: null });
    // old -> v2
    oldPos.keepOpenCart("sale-old");
    expect(takeResepRoundTrip()).toEqual({ saleId: "sale-old", deferred: null });
    // the Resep baru round-trip with the waiting product, both ways
    saveResepRoundTrip("s1", { productId: "p1", unitId: "u1" });
    expect(oldPos.takeResepRoundTrip()).toEqual({ saleId: "s1", deferred: { productId: "p1", unitId: "u1" } });
    oldPos.saveResepRoundTrip("s2", { productId: "p2", unitId: "" });
    expect(takeResepRoundTrip()).toEqual({ saleId: "s2", deferred: { productId: "p2", unitId: "" } });
    // forgetting the cart in one app forgets it in the other
    oldPos.keepOpenCart("x");
    keepOpenCart(null);
    expect(oldPos.takeResepRoundTrip().saleId).toBe("");
    // a broken value from either side never wedges the till
    store.setItem("justmart_pos_deferred", "{oops");
    store.setItem("justmart_pos_draft", "s3");
    expect(takeResepRoundTrip()).toEqual({ saleId: "s3", deferred: null });
    store.setItem("justmart_pos_deferred", '{"unitId":"u"}');
    expect(takeResepRoundTrip().deferred).toBeNull();
    expect(store.raw.size).toBe(0);
  });

  it("a kept cart is taken back only by its own cashier in its own warehouse @SHIP-4", () => {
    const sale = { cashierUserId: "kasir-a", warehouseId: "wh-1" };
    expect(keptCartFits(sale, { userId: "kasir-a", warehouseId: "wh-1" })).toBe(true);
    expect(keptCartFits(sale, { userId: "kasir-b", warehouseId: "wh-1" })).toBe(false);
    expect(keptCartFits(sale, { userId: "kasir-a", warehouseId: "wh-2" })).toBe(false);
    // not known yet on arrival: not held against it
    expect(keptCartFits(sale, { userId: "", warehouseId: "" })).toBe(true);
    // the old app applies the same rule
    expect(oldPos.keptCartFits(sale, { userId: "kasir-b", warehouseId: "wh-1" })).toBe(false);
    expect(oldPos.keptCartFits(sale, { userId: "kasir-a", warehouseId: "wh-1" })).toBe(true);
  });

  it("the till's printer and its out-of-stock switch read the same in both apps @SHIP-4", () => {
    savePrinter(encodePrinter("dev-1", "EPSON | TM-T82"));
    expect(oldPrinter.savedPrinterTarget()).toEqual({ deviceId: "dev-1", printerName: "EPSON | TM-T82" });
    store.setItem(oldPrinter.POS_PRINTER_KEY, "dev-2|Kasir 2");
    expect(printRequest("s")).toEqual({ saleId: "s", connectorDeviceId: "dev-2", printerName: "Kasir 2" });
    // Auto (no printer chosen) and a bare device id
    savePrinter("");
    expect(oldPrinter.savedPrinterTarget()).toEqual({ deviceId: "", printerName: "" });
    expect(decodePrinter("dev-3")).toEqual(oldPrinter.decodePrinter("dev-3"));
    oldPos.saveShowOutOfStock(false);
    expect(store.getItem("justmart_pos_show_oos")).toBe("0");
  });
});

// The old screens kept an unfinished NEW restock order under
// justmart_restock_draft:<user> (their own shape); this app keeps its own under
// justmart_v2_restock_draft:<user>. At the switch to v2.0.0 (and after a visit
// to the old screens at /lama) Buat PO takes the old one over once, so a
// half-typed faktur is not lost. The old form is written here with the OLD
// app's real saver.
function fakeFullStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
  };
}

const box = create(ProductUnitSchema, { id: "u-box", name: "Box", factor: 10n, purchasable: true, active: true, sortOrder: 2 });
const strip = create(ProductUnitSchema, { id: "u-strip", name: "Strip", factor: 1n, isBase: true, purchasable: true, active: true });

function oldSeed() {
  return {
    supplierId: "sup-1",
    invoiceNo: "INV-77",
    invoiceDate: "2026-12-20",
    dueAt: "2027-01-19",
    note: "titip",
    lines: [
      {
        productId: "p-1",
        productName: "Paracetamol",
        productSku: "PCT",
        manufacturerId: "m-1",
        approvedManufacturerIds: ["m-1", "m-2"],
        productUnitId: "u-box",
        units: [strip, box],
        orderedQty: 3,
        costPerItem: 45000,
        discountType: "PERCENT" as const,
        discountPerItem: true,
        discountValue: 12.5,
      },
      {
        productId: "p-2",
        productName: "Kasa",
        productSku: "KS",
        manufacturerId: "",
        approvedManufacturerIds: [],
        productUnitId: "",
        units: [strip],
        orderedQty: 2,
        costPerItem: 0,
        discountType: "FIXED" as const,
        discountPerItem: false,
        discountValue: 0,
      },
    ],
    cartDiscount: 5000,
    ppnEnabled: true,
    ppnRate: 11,
  };
}

describe("Buat PO takes over the old screens' unfinished order", () => {
  let store: ReturnType<typeof fakeFullStorage>;
  beforeEach(() => {
    store = fakeFullStorage();
    vi.stubGlobal("localStorage", store);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("moves the old form into this one once, with every field @SHIP-5", () => {
    saveRestockDraft("u1", oldSeed(), 1000);
    expect(store.getItem("justmart_restock_draft:u1")).not.toBeNull();

    expect(adoptOldDraft(store, "u1", "wh-main")).toBe(true);
    expect(store.getItem("justmart_restock_draft:u1")).toBeNull(); // read once
    const kept = keptPo(store, "u1");
    expect(kept?.savedAt).toBe(1000);
    const f = kept!.form;
    expect(f).toMatchObject({
      supplierId: "sup-1",
      warehouseId: "wh-main",
      invoiceNo: "INV-77",
      invoiceDate: "2026-12-20",
      dueAt: "2027-01-19",
      note: "titip",
      cartDiscount: 5000,
      ppnEnabled: true,
      ppnRate: 11,
    });
    expect(f.lines).toHaveLength(2);
    expect(f.lines[0]).toEqual({
      key: 1,
      productId: "p-1",
      name: "Paracetamol",
      sku: "PCT",
      units: [
        { id: "u-strip", name: "Strip", factor: 1 },
        { id: "u-box", name: "Box", factor: 10 },
      ],
      unitId: "u-box",
      qty: "3",
      price: 45000,
      discountMode: "PERCENT_ITEM",
      discount: 12.5,
      manufacturerId: "m-1",
      makers: ["m-1", "m-2"],
      stock: 0,
      onOrder: 0,
      baseUnit: "Strip",
    });
    // a line with no unit chosen sits on the base unit; no price / discount = empty
    expect(f.lines[1]).toMatchObject({ unitId: "u-strip", qty: "2", price: null, discountMode: "FIXED", discount: null });

    // a second visit finds nothing more to move
    expect(adoptOldDraft(store, "u1", "wh-main")).toBe(false);
    expect(keptPo(store, "u1")?.form.invoiceNo).toBe("INV-77");
  });

  it("never overwrites a newer form of this app; drops junk and other users' forms stay @SHIP-5", () => {
    const mine = { ...newForm("sup-9", "wh-main"), invoiceNo: "MINE" };
    keepPo(store, "u1", mine, 5000);
    saveRestockDraft("u1", oldSeed(), 1000); // older
    expect(adoptOldDraft(store, "u1", "wh-main")).toBe(false);
    expect(keptPo(store, "u1")?.form.invoiceNo).toBe("MINE");
    expect(store.getItem("justmart_restock_draft:u1")).toBeNull();

    // an old form saved later than this one's wins
    saveRestockDraft("u1", oldSeed(), 9000);
    expect(adoptOldDraft(store, "u1", "wh-main")).toBe(true);
    expect(keptPo(store, "u1")?.form.invoiceNo).toBe("INV-77");

    // another user's old form is left for that user
    saveRestockDraft("u2", oldSeed(), 1000);
    expect(adoptOldDraft(store, "u1", "wh-main")).toBe(false);
    expect(store.getItem("justmart_restock_draft:u2")).not.toBeNull();

    // malformed / another version: dropped, nothing kept, no throw
    store.setItem("justmart_restock_draft:u3", "{not json");
    expect(adoptOldDraft(store, "u3", "")).toBe(false);
    expect(store.getItem("justmart_restock_draft:u3")).toBeNull();
    expect(oldDraftForm(JSON.stringify({ v: 2, seed: { lines: [] } }), "")).toBeNull();
    expect(oldDraftForm(JSON.stringify({ v: 1, savedAt: 1, seed: { lines: [{ productName: "no id" }] } }), "")).toBeNull();
  });
});
