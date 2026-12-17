import { describe, expect, it } from "vitest";

import { keepSeen, keepSeenKeys, lowStockNotes, readSeen, requestNotes, SEEN_KEY, seenKey } from "./notifications";

const t = (key: string, vars: Record<string, string>) => `${key}|${Object.values(vars).join(",")}`;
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
});
