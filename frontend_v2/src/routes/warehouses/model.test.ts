import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { WarehouseSchema, WarehouseStatsSchema } from "@gen/warehouse_iface/v1/warehouse_pb";

import { archiveBlock, attentionOf, attentionText, checkForm, joinStats, readForm, type Stats } from "./model";

const wh = (id: string, patch: Partial<{ isDefault: boolean; active: boolean }> = {}) =>
  create(WarehouseSchema, { id, code: id.toUpperCase(), name: `Gudang ${id}`, active: true, ...patch });
const stats = (patch: Partial<Stats> = {}): Stats => ({
  productCount: 0,
  stockValue: 0n,
  lowStockCount: 0,
  expiringSoonCount: 0,
  expiredCount: 0,
  ...patch,
});

describe("warehouse list rows", () => {
  it("pairs each warehouse of the page with its own figures by id, in the page's order @WAREHOUSE-10", () => {
    const res = [
      create(WarehouseStatsSchema, { warehouseId: "b", productCount: 402, stockValue: 88_000_000n }),
      create(WarehouseStatsSchema, { warehouseId: "a", productCount: 1284, stockValue: 212_000_000n, lowStockCount: 6 }),
    ];
    const rows = joinStats([wh("a"), wh("b"), wh("c")], res);
    expect(rows.map((r) => r.w.id)).toEqual(["a", "b", "c"]);
    expect(rows[0]!.stats?.productCount).toBe(1284);
    expect(rows[1]!.stats?.stockValue).toBe(88_000_000n);
    expect(rows[2]!.stats).toBeUndefined();
    expect(joinStats([wh("a")], undefined)[0]!.stats).toBeUndefined();
  });
});

describe("warehouse attention", () => {
  const words = (k: string, n: number) => (k === "ok" ? "Stok aman" : `${n} ${k}`);

  it("expired lots are red, low stock or lots expiring soon amber, none = all fine @WAREHOUSE-11", () => {
    expect(attentionOf(stats())).toEqual({ level: "ok", parts: [] });
    expect(attentionOf(undefined).level).toBe("ok");
    expect(attentionOf(stats({ lowStockCount: 6 })).level).toBe("warning");
    expect(attentionOf(stats({ expiringSoonCount: 2 })).level).toBe("warning");
    expect(attentionOf(stats({ lowStockCount: 6, expiredCount: 1 })).level).toBe("danger");
  });

  it("says the loudest first and leaves out zeros @WAREHOUSE-12", () => {
    const a = attentionOf(stats({ lowStockCount: 6, expiringSoonCount: 3, expiredCount: 1 }));
    expect(attentionText(a, words)).toBe("1 expired · 6 low · 3 soon");
    expect(attentionText(attentionOf(stats({ lowStockCount: 2 })), words)).toBe("2 low");
    expect(attentionText(attentionOf(stats()), words)).toBe("Stok aman");
  });
});

describe("warehouse archive and form", () => {
  it("the main warehouse, an archived one and one holding stock cannot be archived @WAREHOUSE-13", () => {
    expect(archiveBlock(wh("a", { isDefault: true }), stats())).toBe("main");
    expect(archiveBlock(wh("a", { active: false }), stats())).toBe("archived");
    expect(archiveBlock(wh("a"), stats({ productCount: 3 }))).toBe("stock");
    expect(archiveBlock(wh("a"), stats())).toBeNull();
  });

  it("wants a code when adding (upper-cased; fixed after) and a name; the phone may stay empty @WAREHOUSE-14", () => {
    const f = readForm((k) => ({ code: " gd-2 ", name: " Gudang atas ", address: "", phone: "" })[k]);
    expect(f).toEqual({ code: "GD-2", name: "Gudang atas", address: "", phone: "" });
    expect(checkForm(f, false)).toEqual({});
    expect(checkForm({ ...f, code: "", name: "" }, false)).toEqual({ code: "required", name: "required" });
    expect(checkForm({ ...f, code: "" }, true)).toEqual({});
    expect(checkForm({ ...f, phone: "abc" }, true)).toEqual({ phone: "phone" });
  });
});
