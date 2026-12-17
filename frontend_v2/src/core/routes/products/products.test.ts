import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { ProductSchema, ProductUnitSchema } from "@gen/inventory_iface/v1/product_pb";

import { productCsvColumns, productCsvRow, productsCsvName } from "./model/exportCsv";
import { pickedCount, stockIn, stockText, unitGroups } from "./model/stockUnit";
import { defaultHidden, readHidden, readStockUnits, restockColumns, saveHidden, saveStockUnits, toggled } from "./prefs";

const unit = (name: string, factor: bigint, isBase = false, sortOrder = 0) =>
  create(ProductUnitSchema, { name, factor, isBase, active: true, sellable: true, sortOrder });
const tablets = [unit("tablet", 1n, true), unit("strip", 10n, false, 1), unit("box", 100n, false, 2)];

describe("products export", () => {
  it("writes the old list's twelve columns, numbers plain, restock only once arrived @EXPORT-1", () => {
    const cols = productCsvColumns((k) => k);
    expect(cols.map((c) => c.key)).toEqual([
      "sku",
      "name",
      "unit",
      "unitPrice",
      "ready",
      "onOrder",
      "lastOpname",
      "lastRestockPrice",
      "lastRestockQty",
      "lastRestockDiscount",
      "lastRestockArrived",
      "lastSupplier",
    ]);
    expect(cols[0]).toMatchObject({ header: "inventory.products.sku", text: true });

    const arrived = BigInt(Math.floor(new Date(2026, 11, 5, 9, 30).getTime() / 1000));
    const p = create(ProductSchema, {
      sku: "007",
      name: "Paracetamol",
      unit: "tablet",
      unitPrice: 1200n,
      readyStock: 340n,
      onOrderStock: 100n,
      lastStocktakeDate: "2026-11-30",
      lastRestockPrice: 800n,
      lastRestockQty: 200n,
      lastRestockDiscountType: "PERCENT",
      lastRestockDiscountValue: 250n,
      lastRestockArrivedAt: arrived,
      lastRestockSupplierId: "s1",
    });
    expect(productCsvRow(p, (id) => (id === "s1" ? "PBF Sehat" : ""))).toEqual({
      sku: "007",
      name: "Paracetamol",
      unit: "tablet",
      unitPrice: 1200,
      ready: 340,
      onOrder: 100,
      lastOpname: "2026-11-30",
      lastRestockPrice: 800,
      lastRestockQty: 200,
      lastRestockDiscount: "2.5%",
      lastRestockArrived: "2026-12-05 09:30",
      lastSupplier: "PBF Sehat",
    });
    const fixed = productCsvRow(create(ProductSchema, { ...p, lastRestockDiscountType: "FIXED", lastRestockDiscountValue: 5000n }), () => "");
    expect(fixed.lastRestockDiscount).toBe("5000");
    const never = productCsvRow(create(ProductSchema, { sku: "N", name: "Baru", unit: "pcs" }), () => "x");
    expect(never).toMatchObject({ lastRestockPrice: "", lastRestockQty: "", lastRestockDiscount: "", lastRestockArrived: "", lastSupplier: "" });
    expect(productsCsvName("obat", new Date(2026, 0, 7))).toBe("obat-2026-01-07.csv");
  });
});

describe("stock in a pack (Satuan stok)", () => {
  it("divides each row by its own pack and keeps the rest @PRODCOL-1", () => {
    const num = (n: bigint) => n.toString();
    expect(stockIn(345n, tablets, "tablet", {})).toEqual({ qty: 345n, unit: "tablet", rest: 0n, baseUnit: "tablet" });
    const strip = stockIn(345n, tablets, "tablet", { tablet: "strip" });
    expect(strip).toEqual({ qty: 34n, unit: "strip", rest: 5n, baseUnit: "tablet" });
    expect(stockText(strip, num)).toBe("34 strip + 5 tablet");
    expect(stockText(stockIn(300n, tablets, "tablet", { tablet: "box" }), num)).toBe("3 box");
    // A product without that pack, or another base unit's choice, stays in base units.
    expect(stockIn(12n, [unit("botol", 1n, true)], "botol", { tablet: "strip" }).unit).toBe("botol");
    expect(stockIn(12n, tablets, "tablet", { tablet: "dus" }).unit).toBe("tablet");
  });

  it("offers per base unit the catalog's packs plus the ones rows use @PRODCOL-1", () => {
    const catalog = [
      { name: "tablet", active: true, derivatives: [{ name: "box", active: true, sortOrder: 2 }, { name: "strip", active: true, sortOrder: 1 }] },
      { name: "pcs", active: true, derivatives: [] },
      { name: "old", active: false, derivatives: [{ name: "x", active: true, sortOrder: 0 }] },
    ];
    const rows = [
      { unit: "tablet", units: [...tablets, unit("blister", 6n, false, 9)] },
      { unit: "botol", units: [unit("botol", 1n, true), unit("dus", 24n, false, 1)] },
    ];
    const groups = unitGroups(catalog, rows);
    expect(groups).toEqual([
      { baseName: "botol", packs: ["dus"] },
      { baseName: "tablet", packs: ["strip", "box", "blister"] },
    ]);
    expect(pickedCount(groups, { tablet: "strip", pcs: "x", botol: "" })).toBe(1);
  });
});

describe("list preferences", () => {
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it("hides the restock group by default and remembers the columns and units @PRODCOL-2", () => {
    const store = memory();
    expect([...readHidden(store)].sort()).toEqual([...restockColumns].sort());
    expect(defaultHidden.has("stock")).toBe(false);
    const next = toggled(toggled(readHidden(store), "lastSupplier"), "category");
    saveHidden(next, store);
    const back = readHidden(store);
    expect(back.has("lastSupplier")).toBe(false);
    expect(back.has("category")).toBe(true);
    store.setItem("justmart_v2_product_columns", JSON.stringify(["category", "gone"]));
    expect([...readHidden(store)]).toEqual(["category"]);
    store.setItem("justmart_v2_product_columns", "{broken");
    expect(readHidden(store).size).toBe(restockColumns.length);

    saveStockUnits({ tablet: "strip", botol: "" }, store);
    expect(readStockUnits(store)).toEqual({ tablet: "strip" });
  });
});
