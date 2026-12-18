import { describe, expect, it } from "vitest";

import { csvText } from "./csv";
import { bucketsOf, change, spineOf, totalsOf } from "./figures";
import { customPeriod, dayCount, previousOf, quickPeriod, scopeOf } from "./period";
import { productRowsOf, searchProduct, sortedRows, productValue, stockState, userRowsOf } from "./rows";
import { csvTable, shownColumns, viewOf } from "./view";

const ymd = (year: number, month: number, day: number) => ({ year, month, day });
const today = ymd(2026, 12, 14);

describe("Analitik periods", () => {
  it("works out the quick ranges, the period before of the same length and caps a range at 366 days @ANA-1", () => {
    const p = quickPeriod("last14", today);
    expect(scopeOf(p)).toEqual({ from: "2026-12-01", to: "2026-12-14" });
    expect(scopeOf(previousOf(p))).toEqual({ from: "2026-11-17", to: "2026-11-30" });
    expect(scopeOf(quickPeriod("lastMonth", today))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(scopeOf(quickPeriod("today", today))).toEqual({ from: "2026-12-14", to: "2026-12-14" });
    // A custom range in either order; a longer one keeps its last 366 days.
    expect(scopeOf(customPeriod(ymd(2026, 12, 9), ymd(2026, 12, 2)))).toEqual({ from: "2026-12-02", to: "2026-12-09" });
    const long = customPeriod(ymd(2024, 1, 1), today);
    expect(dayCount(long)).toBe(366);
    expect(scopeOf(long).to).toBe("2026-12-14");
  });

  it("opens the view an old link asks for @ANA-7", () => {
    expect(viewOf("products")).toBe("products");
    expect(viewOf("product")).toBe("products");
    expect(viewOf("user")).toBe("users");
    expect(viewOf("daily")).toBe("daily");
    expect(viewOf("margins")).toBe("daily");
    expect(viewOf(null)).toBe("daily");
  });
});

describe("Harian", () => {
  it("reads the tiles from the headline and compares with the period before @ANA-3", () => {
    const now = totalsOf({ revenue: 59_400_000, cogs: 44_500_000, profit: 14_900_000, salesCount: 640 }, { qtySold: 1200 }, 14);
    expect(now).toEqual({ sales: 59_400_000, cost: 44_500_000, profit: 14_900_000, tx: 640, items: 1200, perDay: 4_242_857, refunds: 0, refundCount: 0, service: 0 });
    expect(change(109, 100)).toBe(9);
    expect(change(5, 0)).toBeNull();
    expect(totalsOf(undefined, undefined, 1).sales).toBe(0);
  });

  it("cuts the period into weeks keyed like the server, first and last cut to the range @ANA-3", () => {
    const r = { start: ymd(2026, 12, 2), end: ymd(2026, 12, 15) };
    const spine = spineOf(r, "week");
    expect(spine).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
    const rows = bucketsOf(spine, "week", r, { "2026-12-07": { revenue: 300, cogs: 200, profit: 100, salesCount: 3 } }, { "2026-12-07": { qtySold: 9 } });
    expect(rows[0]!.start).toEqual(ymd(2026, 12, 2));
    expect(rows[0]!.end).toEqual(ymd(2026, 12, 6));
    expect(rows[1]).toMatchObject({ key: "2026-12-07", sales: 300, cost: 200, profit: 100, tx: 3, items: 9, end: ymd(2026, 12, 13) });
    expect(rows[2]!.end).toEqual(ymd(2026, 12, 15));
    expect(rows[2]!.sales).toBe(0);
  });
});

describe("Produk and Pengguna", () => {
  it("builds product rows with value, margin and the stock state, searchable by name and SKU @ANA-4", () => {
    const refs = new Map([
      ["a", { name: "Omeprazole 20 mg", sku: "OMP-20" }],
      ["b", { name: "Paracetamol 500 mg", sku: "PCT-500" }],
      ["c", { name: "Betadine 30 ml", sku: "BTD-30" }],
    ]);
    const rows = productRowsOf(
      ["a", "b", "c", "d"],
      { a: { itemRevenue: 8_256_000, grossProfit: 1_290_000, qtySold: 86 }, b: { itemRevenue: 4_284_000, grossProfit: 1_071_000, qtySold: 612 }, c: { itemRevenue: 616_000, grossProfit: 154_000, qtySold: 22 } },
      { a: { units: 12 }, b: { units: 1140 }, c: { units: 6, expiringUnits: 6 } },
      refs,
      20,
    );
    expect(rows.map((r) => [r.id, r.state])).toEqual([
      ["a", "low"],
      ["b", "ok"],
      ["c", "expiring"],
      ["d", "empty"],
    ]);
    expect(rows[0]!.margin).toBeCloseTo(0.156, 3);
    expect(rows[3]).toMatchObject({ name: "—", qty: 0, value: 0, margin: 0 });
    expect(stockState(0, 0, 5)).toBe("empty");
    expect(rows.filter((r) => searchProduct(r, "pct")).map((r) => r.id)).toEqual(["b"]);
    // The stock column sorts what needs action first.
    expect(sortedRows(rows, { key: "stock", desc: false }, productValue).map((r) => r.id)).toEqual(["d", "c", "a", "b"]);
  });

  it("builds cashier rows with the average sale and units @ANA-5", () => {
    const rows = userRowsOf(
      ["u1", "u2"],
      { u1: { revenue: 2_600_000, salesCount: 28, profit: 600_000 } },
      { u1: { qtySold: 96 } },
      new Map([["u1", "Dewi"]]),
    );
    expect(rows[0]).toEqual({ id: "u1", name: "Dewi", tx: 28, sales: 2_600_000, items: 96, avg: 92_857, profit: 600_000, refunds: 0 });
    expect(rows[1]).toMatchObject({ name: "—", tx: 0, avg: 0 });
  });

  it("exports the shown columns, rows in their order, numbers plain @ANA-6", () => {
    const cols = [
      { key: "name", header: "Kasir", csv: (r: { name: string; sales: number }) => r.name },
      { key: "sales", header: "Penjualan", csv: (r: { name: string; sales: number }) => r.sales },
      { key: "hidden", header: "Profit", csv: () => 1 },
    ];
    const shown = shownColumns(cols, ["hidden"]);
    const { header, rows } = csvTable(shown as never, [
      { name: "Dewi, A", sales: 2_600_000 },
      { name: "Rudi", sales: 0 },
    ]);
    expect(csvText(header, rows)).toBe('Kasir,Penjualan\r\n"Dewi, A",2600000\r\nRudi,0\r\n');
  });
});
