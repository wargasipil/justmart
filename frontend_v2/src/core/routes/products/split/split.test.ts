import { create } from "@bufbuild/protobuf";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { ProductSchema, ProductUnitSchema } from "@gen/inventory_iface/v1/product_pb";

import { tabsFor } from "../../productDetail/tabs";
import { DEFAULT_SPLIT, readSplit, saveSplit, SPLIT_KEY } from "./splitSize";
import { tabGroups } from "./tabGroups";
import { nextRow } from "./useSplitKeys";

function memoryStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    raw: m,
  };
}

// Labels as the Indonesian screen shows them, enough for the group titles.
const words: Record<string, string> = {
  "v2.productDetail.tab.summary": "Ringkasan",
  "v2.productDetail.tab.prices": "Harga",
  "v2.productDetail.tab.stock": "Stok",
  "v2.productDetail.tab.history": "Riwayat",
  "v2.productDetail.tab.other": "Lainnya",
  "inventory.batches.title": "Batch",
};
const t = ((k: string) => words[k] ?? k) as unknown as TFunction;
const product = create(ProductSchema, {
  id: "p1",
  name: "Amoxicillin 500 mg",
  units: [create(ProductUnitSchema, { name: "strip", factor: 1n, isBase: true, active: true })],
  manufacturerIds: ["m1"],
});

describe("products split view", () => {
  it("keeps the divider per PC; a broken or missing value falls back to 50/50 @PSPLIT-5", () => {
    const store = memoryStore();
    expect(readSplit(store)).toEqual([...DEFAULT_SPLIT]);
    saveSplit([62.345, 37.655], store);
    expect(store.raw.get(SPLIT_KEY)).toBe("[62.3,37.7]");
    expect(readSplit(store)).toEqual([62.3, 37.7]);
    // reading never rewrites (the choice is only changed by a drag)
    expect(store.raw.get(SPLIT_KEY)).toBe("[62.3,37.7]");
    for (const broken of ["nope", "{}", "[50]", '["a","b"]', "[90,10]", "[20,80]", "[60,60]", "null"]) {
      const s = memoryStore({ [SPLIT_KEY]: broken });
      expect(readSplit(s), broken).toEqual([50, 50]);
      expect(s.raw.get(SPLIT_KEY), "never erased").toBe(broken);
    }
    expect(readSplit(null)).toEqual([50, 50]);
  });

  it("folds the page's tabs into 5 groups, the open one reads 'Stok · Batch', the dot sits on its group @PSPLIT-6", () => {
    const expiry = { lots: 3, urgent: 0, soon: 1 };
    const manager = tabGroups(tabsFor(t, product, true, expiry), "batches");
    expect(manager.map((g) => g.label)).toEqual(["Ringkasan", "Harga", "Stok", "Riwayat", "Lainnya"]);
    expect(manager[0].tab?.value).toBe("summary");
    expect(manager.find((g) => g.active)?.title).toBe("Stok · Batch");
    expect(manager.filter((g) => g.active)).toHaveLength(1);
    expect(manager.filter((g) => g.needsAction).map((g) => g.label)).toEqual(["Stok"]);
    expect(manager[1].tabs.map((x) => x.value)).toEqual(["units", "tiers", "discounts"]);
    expect(manager[2].tabs.map((x) => x.value)).toEqual(["batches", "movements"]);
    expect(manager[3].tabs.map((x) => x.value)).toEqual(["selling-price", "tier-price", "restock-price"]);
    expect(manager[4].tabs.map((x) => x.value)).toEqual(["makers", "picture", "label"]);
    expect(manager[2].tabs[0].count).toBe(3);

    // the till: no Pabrik tab; no lots due = no dot; Ringkasan open
    const till = tabGroups(tabsFor(t, product, false, { lots: 2, urgent: 0, soon: 0 }), "summary");
    expect(till[4].tabs.map((x) => x.value)).toEqual(["picture", "label"]);
    expect(till.some((g) => g.needsAction)).toBe(false);
    expect(till.find((g) => g.active)?.title).toBe("Ringkasan");
    expect(till[2].title).toBe("Stok");
  });

  it("Up / Down stop at the page's first and last row", () => {
    const ids = ["a", "b", "c"];
    expect(nextRow(ids, "a", 1)).toBe("b");
    expect(nextRow(ids, "c", 1)).toBeNull();
    expect(nextRow(ids, "a", -1)).toBeNull();
    expect(nextRow(ids, "b", -1)).toBe("a");
    expect(nextRow(ids, "gone", 1)).toBe("a");
  });
});
