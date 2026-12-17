import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadShowOutOfStock, saveResepRoundTrip, saveShowOutOfStock, takeResepRoundTrip } from "./posStorage";

// A Map behind the Storage calls the module makes (the tests run in node).
function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

describe("cashier storage", () => {
  let store: ReturnType<typeof fakeStorage>;
  beforeEach(() => {
    store = fakeStorage();
    vi.stubGlobal("localStorage", store);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the cart and the waiting product across Resep baru, read once; a bad value cannot wedge the cashier @POS-16", () => {
    saveResepRoundTrip("sale-1", { productId: "p2", unitId: "u2" });
    expect(takeResepRoundTrip()).toEqual({ saleId: "sale-1", deferred: { productId: "p2", unitId: "u2" } });
    expect(takeResepRoundTrip()).toEqual({ saleId: "", deferred: null });
    store.setItem("justmart_pos_deferred", "{not json");
    expect(takeResepRoundTrip()).toEqual({ saleId: "", deferred: null });
    expect(store.raw.size).toBe(0);
    // the same keys as the old cashier
    saveResepRoundTrip("s", null);
    expect(store.getItem("justmart_pos_draft")).toBe("s");
  });

  it("shows out-of-stock products unless this device turned them off", () => {
    expect(loadShowOutOfStock()).toBe(true);
    saveShowOutOfStock(false);
    expect(loadShowOutOfStock()).toBe(false);
  });
});
