import { describe, expect, it } from "vitest";

import {
  bellCount,
  DEFAULT_CASH_DAYS,
  defaultCashNotes,
  defaultCashSeenKey,
  keepSeen,
  keepSeenKeys,
  lowStockNotes,
  moreLowStockNotes,
  moreSeenKey,
  readSeen,
  requestNotes,
  SEEN_KEY,
  seenKey,
  updateNotes,
  updateSeenKey,
} from "./notifications";

const t = (key: string, vars: Record<string, string | number>) => `${key}|${Object.values(vars).join(",")}`;
const p = (id: string, name: string, readyStock: number) => ({ id, name, sku: id.toUpperCase(), unit: "tablet", readyStock: BigInt(readyStock) });

function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

describe("top-bar bell", () => {
  it("lists empty shelves first in red, then low stock in amber, each opening its product @BELL-1", () => {
    const notes = lowStockNotes([p("a", "Vitamin C", 4), p("b", "Amoxicillin", 0), p("c", "Antasida", 4)], new Set(), t);
    expect(notes.map((n) => [n.id, n.status])).toEqual([
      ["b", "failed"],
      ["c", "warning"],
      ["a", "warning"],
    ]);
    expect(notes[0]!.title).toBe("v2.bell.out|Amoxicillin");
    expect(notes[1]!.detail).toBe("v2.bell.lowDetail|4,tablet,C");
    expect(notes[0]!.href).toBe("/products/b");
  });

  it("read is per device and per stock level: a product comes back unread when its stock drops @BELL-2", () => {
    const store = memory();
    const items = [p("a", "Vitamin C", 4), p("b", "Amoxicillin", 2)];
    keepSeen(new Set(items.map(seenKey)), items, store);
    const seen = readSeen(store);
    expect(lowStockNotes(items, seen, t).every((n) => !n.unread)).toBe(true);
    const dropped = [p("a", "Vitamin C", 3), p("b", "Amoxicillin", 2)];
    expect(lowStockNotes(dropped, seen, t).map((n) => [n.id, n.unread])).toEqual([
      ["b", false],
      ["a", true],
    ]);
    // keys of products no longer listed are dropped; a bad value reads as nothing read
    keepSeen(seen, [items[1]!], store);
    expect(JSON.parse(store.m.get(SEEN_KEY)!)).toEqual(["b:2"]);
    expect(readSeen(memory({ [SEEN_KEY]: "{bad" })).size).toBe(0);
  });
});

describe("bell: transfer requests", () => {
  it("lists the requests waiting for the viewer, each opening its request, read per device @TRANSFER-26", () => {
    const r = { id: "r1", requestNo: "TRQ-2026-0001", fromWarehouseName: "Gudang", toWarehouseName: "Toko", requestedByName: "Rina", lineCount: 2 };
    const store = memory();
    const notes = requestNotes([r], new Set(), t);
    expect(notes).toEqual([
      expect.objectContaining({
        id: "trq:r1",
        title: "v2.transfers.req.bell|TRQ-2026-0001,Toko,Gudang,2",
        detail: "v2.transfers.req.bellDetail|Rina",
        status: "warning",
        unread: true,
        href: "/inventory/transfers/requests/r1",
      }),
    ]);
    // read, then a low-stock key and the request key both survive; a decided request's key goes.
    keepSeenKeys(new Set(["trq:r1", "a:4", "trq:gone"]), ["trq:r1", "a:4"], store);
    const seen = readSeen(store);
    expect([...seen].sort()).toEqual(["a:4", "trq:r1"]);
    expect(requestNotes([r], seen, t)[0]!.unread).toBe(false);
  });

  it("tells the owner a new version is out, opening Pengaturan > Pembaruan, unread until read @BELL-3", () => {
    const info = { updateAvailable: true, latestVersion: "1.8.0" };
    const [n] = updateNotes(info, new Set(), t);
    expect(n).toMatchObject({ id: "upd:1.8.0", title: "v2.bell.update|1.8.0", status: "info", unread: true, href: "/settings?section=updates" });
    expect(updateNotes(info, new Set([updateSeenKey("1.8.0")]), t)[0]!.unread).toBe(false);
    // the next release comes back unread
    expect(updateNotes({ updateAvailable: true, latestVersion: "1.9.0" }, new Set([updateSeenKey("1.8.0")]), t)[0]!.unread).toBe(true);
    expect(updateNotes({ updateAvailable: false, latestVersion: "1.8.0" }, new Set(), t)).toEqual([]);
    expect(updateNotes(undefined, new Set(), t)).toEqual([]);
  });

  it("past the listed page, one item says how many more are low and the badge counts them all @BELL-4", () => {
    const shown = [p("a", "Vitamin C", 0), p("b", "Amoxicillin", 2)];
    const items = [...lowStockNotes(shown, new Set(), t), ...moreLowStockNotes(130, 2, new Set(), t)];
    expect(items.at(-1)).toMatchObject({ id: "low-more:130", title: "v2.bell.more|128", unread: true });
    expect(items.at(-1)!.href).toBeUndefined();
    expect(bellCount(items, 130, 2)).toBe(130);
    // read: only the two listed count; everything listed: no extra item
    const read = [...lowStockNotes(shown, new Set(), t), ...moreLowStockNotes(130, 2, new Set([moreSeenKey(130)]), t)];
    expect(bellCount(read, 130, 2)).toBe(2);
    expect(moreLowStockNotes(2, 2, new Set(), t)).toEqual([]);
    expect(bellCount(lowStockNotes(shown, new Set(), t), 2, 2)).toBe(2);
  });
});

describe("default cash account notice", () => {
  const now = 1_800_000_000;
  const row = (over: Partial<Parameters<typeof defaultCashNotes>[0][number]> = {}) => ({
    warehouseName: "Gudang Utama",
    cashAccountId: "acc-1",
    defaultCashAccountId: "acc-1",
    defaultCashAccountName: "Kas Gudang Utama",
    defaultCashAccountCreatedAt: BigInt(now - 3600),
    ...over,
  });
  it("tells the owner once per made account, opening it, until read; not when swapped, none made or old @FIN-44", () => {
    const notes = defaultCashNotes(
      [
        row(),
        row({ warehouseName: "Cabang", cashAccountId: "laci", defaultCashAccountId: "acc-2", defaultCashAccountName: "Kas Cabang" }),
        row({ warehouseName: "Kosong", cashAccountId: "", defaultCashAccountId: "", defaultCashAccountName: "" }),
        row({ warehouseName: "Lama", cashAccountId: "acc-3", defaultCashAccountId: "acc-3", defaultCashAccountCreatedAt: BigInt(now - DEFAULT_CASH_DAYS * 86400 - 1) }),
      ],
      new Set(),
      t,
      now,
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      id: defaultCashSeenKey("acc-1"),
      title: "v2.bell.defaultCash|Kas Gudang Utama,Gudang Utama",
      detail: "v2.bell.defaultCashDetail|",
      status: "info",
      unread: true,
      href: "/cash-bank/acc-1?opening=1",
    });
    expect(defaultCashNotes([row()], new Set([defaultCashSeenKey("acc-1")]), t, now)[0].unread).toBe(false);
  });
});
