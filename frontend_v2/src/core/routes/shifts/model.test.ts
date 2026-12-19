import { describe, expect, it } from "vitest";

import { countLines, countTotal, counted, differenceTone, emptyCount, reportGroups, savedDrawer, saveDrawer, type ShiftLike, waText } from "./model";

function memory(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  };
}

const shift = (over: Partial<ShiftLike> = {}): ShiftLike => ({
  drawerName: "Laci 1",
  openedByName: "Dewi",
  closedByName: "Dewi",
  openedAt: 0n,
  closedAt: 0n,
  openingCash: 300_000n,
  expectedCash: 1_874_000n,
  countedCash: 1_854_500n,
  difference: -19_500n,
  cashSales: 1_620_000n,
  cashIn: 0n,
  cashOut: 45_000n,
  cashRefunds: 1_000n,
  refundCount: 1,
  saleCount: 41,
  itemsSold: 63n,
  discounts: 18_000n,
  serviceCharges: 0n,
  takings: [
    { method: "CASH", amount: 1_620_000n },
    { method: "QRIS", amount: 1_185_500n },
    { method: "CARD", amount: 214_000n },
  ],
  moves: [{ direction: 2, amount: 45_000n, note: "es batu + gas" }],
  ...over,
});

describe("shift drawer per PC", () => {
  it("remembers the drawer per warehouse @SHIFT-9", () => {
    const s = memory();
    expect(savedDrawer("wh-a", s)).toBe("");
    saveDrawer("wh-a", "d1", s);
    saveDrawer("wh-b", "d2", s);
    expect(savedDrawer("wh-a", s)).toBe("d1");
    expect(savedDrawer("wh-b", s)).toBe("d2");
    saveDrawer("wh-a", "", s);
    expect(savedDrawer("wh-a", s)).toBe("");
    s.setItem("justmart_pos_drawer", "not json");
    expect(savedDrawer("wh-b", s)).toBe("");
  });
});

describe("shift count", () => {
  it("adds notes per denomination and the coins @SHIFT-10", () => {
    const d = emptyCount();
    expect(counted(d)).toBe(false);
    d.notes[100_000] = 9;
    d.notes[50_000] = 11;
    d.notes[20_000] = 14;
    d.notes[10_000] = 8;
    d.notes[5_000] = 6;
    d.notes[2_000] = 4;
    d.notes[1_000] = 0;
    d.coins = 6_500;
    expect(counted(d)).toBe(true);
    // The mockup's count: Rp 1.854.500.
    expect(countTotal(d)).toBe(1_854_500);
    expect(countLines(d).map((l) => [Number(l.denomination), l.count])).toEqual([
      [100_000, 9],
      [50_000, 11],
      [20_000, 14],
      [10_000, 8],
      [5_000, 6],
      [2_000, 4],
    ]);
    expect(differenceTone(1_854_500 - 1_874_000)).toBe("short");
    expect(differenceTone(0)).toBe("even");
    expect(differenceTone(500)).toBe("over");
  });
});

describe("shift report", () => {
  it("builds the mockup's three blocks and a WA text @SHIFT-11", () => {
    const g = reportGroups(shift(), true);
    expect(g[0].map((l) => l.key)).toEqual(["opening", "cashSales", "qris", "card", "cashOut", "refunds"]);
    expect(g[0].find((l) => l.key === "cashOut")).toMatchObject({ amount: 45_000, note: "es batu + gas", negative: true });
    expect(g[0].find((l) => l.key === "refunds")).toMatchObject({ n: 1, negative: true });
    expect(g[1].map((l) => [l.key, l.amount])).toEqual([
      ["expected", 1_874_000],
      ["counted", 1_854_500],
      ["difference", -19_500],
    ]);
    expect(g[2].map((l) => l.key)).toEqual(["items", "discounts"]);
    // An open shift shows only the expected cash.
    expect(reportGroups(shift(), false)[1].map((l) => l.key)).toEqual(["expected"]);

    const text = waText("Laporan shift", "Dewi · Laci 1", g, (l) => l.key, (l) => String(l.amount));
    expect(text.split("\n")[0]).toBe("*Laporan shift*");
    expect(text).toContain("difference: -19500");
    expect(text).toContain("\n\nexpected: 1874000");
  });
});
