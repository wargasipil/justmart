import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { ProductPriceTierSchema } from "@gen/inventory_iface/v1/product_price_tier_pb";
import { ProductSchema, ProductUnitSchema } from "@gen/inventory_iface/v1/product_pb";
import { StockLevelSchema } from "@gen/inventory_iface/v1/stock_pb";
import { PaymentSource, SaleItemSchema, SaleSchema } from "@gen/pos_iface/v1/sale_pb";

import { decodePrinter, encodePrinter } from "../../../lib/printer";
import {
  bulkHint,
  CATALOG_LIMIT,
  catalogIsPartial,
  changeDue,
  discountFromWire,
  discountToWire,
  exactSku,
  finishProblem,
  hiddenOutOfStock,
  keepFound,
  linePrice,
  mergeProducts,
  type FinishState,
  nudge,
  paidAmount,
  paymentPart,
  quickAmounts,
  rxMissingLines,
  searchRows,
  sourceOf,
  sumStockByProduct,
} from "./cart";
import { addDays, checkCreditCheckout, creditOwed, creditRequest } from "../../credit/model";

const unit = (id: string, name: string, factor: number, price: number, extra = {}) =>
  create(ProductUnitSchema, { id, name, factor: BigInt(factor), sellPrice: BigInt(price), sellable: true, active: true, isBase: factor === 1, ...extra });
const tier = (unitId: string, minQty: number, price: number) => create(ProductPriceTierSchema, { productUnitId: unitId, minQty, price: BigInt(price) });

const para = create(ProductSchema, {
  id: "p1",
  sku: "PCT-500",
  name: "Paracetamol 500 mg",
  active: true,
  units: [unit("p1-tab", "tablet", 1, 1_000), unit("p1-strip", "strip", 10, 9_000)],
  priceTiers: [tier("p1-strip", 5, 8_000), tier("p1-strip", 10, 7_500)],
});
const amox = create(ProductSchema, {
  id: "p2",
  sku: "AMX-500",
  name: "Amoxicillin 500 mg",
  active: true,
  prescriptionRequired: true,
  units: [unit("p2-tab", "tablet", 1, 2_500)],
});
const old = create(ProductSchema, { id: "p3", sku: "OLD-1", name: "Paracetamol sirup", active: false, units: [unit("p3-btl", "botol", 1, 15_000)] });
const lvl = (productId: string, qty: number, expiryDate = "") => create(StockLevelSchema, { productId, currentQuantity: BigInt(qty), expiryDate });

describe("cashier stock and search", () => {
  it("a pack that holds back expired lots counts them as expired; one that does not sells every lot @POS-9", () => {
    const levels = [lvl("p1", 30, "2027-01-01"), lvl("p1", 20, "2026-12-01"), lvl("p2", 5, "")];
    const pharmacy = sumStockByProduct(levels, true, "2026-12-15");
    expect(pharmacy.get("p1")).toEqual({ sellable: 30n, expired: 20n });
    expect(pharmacy.get("p2")).toEqual({ sellable: 5n, expired: 0n });
    expect(sumStockByProduct(levels, false, "2026-12-15").get("p1")).toEqual({ sellable: 50n, expired: 0n });
  });

  it("lists each sellable unit of the matching active products; out of stock is dropped before the cap when hidden @POS-10", () => {
    const stock = sumStockByProduct([lvl("p1", 25)], true, "2026-12-15");
    const all = searchRows([para, amox, old], stock, "", true);
    expect(all.map((r) => `${r.product.sku}/${r.unit.name}/${r.available}`)).toEqual(["PCT-500/tablet/25", "PCT-500/strip/2", "AMX-500/tablet/0"]);
    expect(searchRows([para, amox, old], stock, "amx", true).map((r) => r.product.id)).toEqual(["p2"]);
    expect(searchRows([para, amox, old], stock, "sirup", true)).toEqual([]);
    // hidden out-of-stock rows do not use up the cap
    expect(searchRows([amox, para], stock, "", false, 1).map((r) => r.unit.id)).toEqual(["p1-tab"]);
    // the bulk hint is the first cheaper rung
    expect(all[1]!.bulk?.minQty).toBe(5);
    expect(bulkHint(para.priceTiers, para.units[0]!)).toBeNull();
  });

  it("a scanned SKU matches exactly over the whole catalog, any case @POS-11", () => {
    expect(exactSku([para, amox], " amx-500 ")?.id).toBe("p2");
    expect(exactSku([para, amox], "AMX")).toBeNull();
    expect(exactSku([old], "OLD-1")).toBeNull();
  });

  it("a catalog at the load cap is partial; products found on the server join it once, the newest kept @POS-25", () => {
    expect(catalogIsPartial(CATALOG_LIMIT - 1)).toBe(false);
    expect(catalogIsPartial(CATALOG_LIMIT)).toBe(true);
    const far = create(ProductSchema, { id: "p1500", sku: "FAR-1500", name: "Zinc 20 mg", active: true, units: [unit("z-tab", "tablet", 1, 1_500)] });
    const farNewer = create(ProductSchema, { ...far, name: "Zinc 20 mg (baru)" });
    // a product the catalog already holds is never listed twice
    expect(mergeProducts([para, amox], [amox, far]).map((p) => p.id)).toEqual(["p1", "p2", "p1500"]);
    expect(mergeProducts([para], [])).toEqual([para]);
    // a found product scans and searches like a loaded one
    const merged = mergeProducts([para, amox], [far]);
    expect(exactSku(merged, "far-1500")?.id).toBe("p1500");
    expect(searchRows(merged, sumStockByProduct([lvl("p1500", 4)], true, "2026-12-15"), "zinc", false).map((r) => `${r.product.id}/${r.available}`)).toEqual(["p1500/4"]);
    // keepFound: one entry per product, the newest copy first, capped
    const kept = keepFound([far, para], [farNewer]);
    expect(kept.map((p) => p.name)).toEqual(["Zinc 20 mg (baru)", "Paracetamol 500 mg"]);
    expect(keepFound([para, amox], [far], 2).map((p) => p.id)).toEqual(["p1500", "p1"]);
  });
});

const sale = (items: { id: string; productId: string; qty?: number }[], total = 10_000, prescriptionId = "") =>
  create(SaleSchema, { total: BigInt(total), prescriptionId, items: items.map((i) => create(SaleItemSchema, { ...i, qty: i.qty ?? 1 })) });

describe("finishing a sale", () => {
  const base: FinishState = { sale: sale([{ id: "i1", productId: "p1" }]), rxMissing: 0, pay: "cash", paid: 10_000, credit: false, creditOk: true, downPayment: 0 };

  it("says why a sale cannot finish yet, in order: empty, prescription, Tempo form, cash short @POS-12", () => {
    expect(finishProblem(base)).toBeNull();
    expect(finishProblem({ ...base, sale: null })).toBe("empty");
    expect(finishProblem({ ...base, sale: sale([]) })).toBe("empty");
    expect(finishProblem({ ...base, rxMissing: 1, paid: 0 })).toBe("rx");
    expect(finishProblem({ ...base, credit: true, creditOk: false })).toBe("credit");
    // card TP1: Tempo on a cart of Rp 0 says why, not "complete the credit details"
    expect(finishProblem({ ...base, credit: true, creditOk: false, creditZero: true })).toBe("creditZero");
    expect(finishProblem({ ...base, credit: false, creditZero: true })).toBeNull();
    expect(finishProblem({ ...base, paid: 9_999 })).toBe("short");
    expect(finishProblem({ ...base, paid: null, pay: "nonCash" })).toBeNull();
    // Tempo: the cash due now is the down payment only
    expect(finishProblem({ ...base, credit: true, downPayment: 3_000, paid: 3_000 })).toBeNull();
    expect(finishProblem({ ...base, credit: true, downPayment: 3_000, paid: 2_000 })).toBe("short");
    // the prescription gate lists the lines of prescription-only products
    const s = sale([{ id: "i1", productId: "p1" }, { id: "i2", productId: "p2" }]);
    expect(rxMissingLines(s, (id) => id === "p2")).toEqual(["i2"]);
    expect(rxMissingLines(sale([{ id: "i2", productId: "p2" }], 1, "rx1"), (id) => id === "p2")).toEqual([]);
  });

  it("cash keeps what was handed over and shows the change; non-cash pays exactly what is due @POS-13", () => {
    expect(paidAmount({ ...base, paid: 20_000 })).toBe(20_000n);
    expect(changeDue({ ...base, paid: 20_000 })).toBe(10_000);
    expect(paidAmount({ ...base, pay: "nonCash", paid: null })).toBe(10_000n);
    expect(changeDue({ ...base, pay: "nonCash", paid: null })).toBe(0);
    expect(paidAmount({ ...base, credit: true, downPayment: 4_000, pay: "nonCash" })).toBe(4_000n);
    expect(sourceOf("cash")).toBe(PaymentSource.CASH);
    expect(sourceOf("nonCash")).toBe(PaymentSource.NON_CASH);
  });

  it("offers the next round cash amounts above the total, three at most @POS-14", () => {
    expect(quickAmounts(0)).toEqual([]);
    expect(quickAmounts(102_500)).toEqual([105_000, 110_000, 150_000]);
    expect(quickAmounts(45_000)).toEqual([50_000, 100_000]);
  });

  it("Tempo with no uang muka (empty or 0) takes no money and needs no payment method @CREDIT-22", () => {
    const today = { year: 2026, month: 12, day: 15 };
    for (const down of [null, 0]) {
      const tempo = { ...base, credit: true, paid: 50_000, downPayment: down };
      // nothing paid, no payment source, whatever was typed under Tunai before
      expect(paymentPart(tempo)).toEqual({ source: PaymentSource.UNSPECIFIED, paid: 0n });
      expect(paymentPart({ ...tempo, pay: "nonCash" })).toEqual({ source: PaymentSource.UNSPECIFIED, paid: 0n });
      // the form is complete without a payment: the whole total is owed
      const form = { customerId: "c1", dueDate: addDays(today, 30), downPayment: down, total: 10_000, hasItems: true, cash: true, paid: null };
      expect(checkCreditCheckout(form, today)).toEqual({});
      expect(creditOwed(form)).toBe(10_000);
      expect(creditRequest(form).downPayment).toBe(0n);
      expect(finishProblem({ ...base, credit: true, paid: null, downPayment: 0 })).toBeNull();
    }
    // with a down payment the till takes it as usual
    expect(paymentPart({ ...base, credit: true, paid: 5_000, downPayment: 4_000 })).toEqual({ source: PaymentSource.CASH, paid: 5_000n });
  });
});

describe("cart lines", () => {
  it("hints the next bulk price two or fewer units away, and sends discounts in the server's units @POS-15", () => {
    const item = { productUnitId: "p1-strip", qty: 3, unitPriceSnapshot: 9_000n };
    expect(nudge(item, para.priceTiers)).toEqual({ more: 2, price: 8_000n });
    expect(nudge({ ...item, qty: 2 }, para.priceTiers)).toBeNull();
    expect(nudge({ ...item, qty: 5, unitPriceSnapshot: 8_000n }, para.priceTiers)).toBeNull();
    expect(nudge({ ...item, qty: 9, unitPriceSnapshot: 8_000n }, para.priceTiers)).toEqual({ more: 1, price: 7_500n });
    expect(discountToWire("PERCENT", 12.5)).toBe(1250);
    expect(discountToWire("FIXED", 5000)).toBe(5000);
    expect(discountFromWire("PERCENT", 1250)).toBe(12.5);
  });
});

describe("till settings", () => {
  it("stores the receipt printer as device|printer, empty for automatic @POS-17", () => {
    expect(encodePrinter("dev-1", "EPSON TM-T82")).toBe("dev-1|EPSON TM-T82");
    expect(decodePrinter("dev-1|EPSON TM-T82")).toEqual({ deviceId: "dev-1", printerName: "EPSON TM-T82" });
    expect(encodePrinter("", "x")).toBe("");
    expect(decodePrinter("")).toEqual({ deviceId: "", printerName: "" });
    expect(decodePrinter("dev-2")).toEqual({ deviceId: "dev-2", printerName: "" });
  });
});

describe("cashier hints", () => {
  it("an empty list says how many matching products are hidden for being out of stock @POS-19", () => {
    const stock = sumStockByProduct([lvl("p1", 25)], true, "2026-12-15");
    // Amoxicillin matches but has no stock: hidden while out of stock is hidden
    expect(searchRows([para, amox, old], stock, "amox", false)).toEqual([]);
    expect(hiddenOutOfStock([para, amox, old], stock, "amox")).toBe(1);
    // Paracetamol has stock: nothing of it is hidden; the archived sirup never counts
    expect(hiddenOutOfStock([para, amox, old], stock, "paracetamol")).toBe(0);
    expect(hiddenOutOfStock([para, amox, old], stock, "")).toBe(1);
    expect(hiddenOutOfStock([para, amox, old], stock, "zzz")).toBe(0);
  });

  it("a grosir line strikes through the normal price; the automatic discount shows Promo @POS-20", () => {
    const line = (o: object) =>
      create(SaleItemSchema, { tierMinQty: 0, listPriceSnapshot: 9_000n, unitPriceSnapshot: 9_000n, lineDiscount: 0n, discountManual: false, ...o });
    expect(linePrice(line({ tierMinQty: 5, unitPriceSnapshot: 8_000n }))).toEqual({ struck: 9_000n, promo: false });
    expect(linePrice(line({}))).toEqual({ struck: null, promo: false });
    expect(linePrice(line({ lineDiscount: 500n }))).toEqual({ struck: null, promo: true });
    // the cashier's own discount is not a promo, nor is one on a grosir line
    expect(linePrice(line({ lineDiscount: 500n, discountManual: true })).promo).toBe(false);
    expect(linePrice(line({ tierMinQty: 5, unitPriceSnapshot: 8_000n, lineDiscount: 500n })).promo).toBe(false);
  });
});
