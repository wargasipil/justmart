import { describe, expect, it } from "vitest";

import { type Clients, loadRows, loadSummary, type MetricClient, METRIC, narrows, scopeFor, wireFilters } from "../../../lib/metrics";
import { bucketsOf, totalsOf } from "./figures";
import { basisOf, filterScope, limitsOf, noFilters, readFilters, setFilterParams, withFilter } from "./filters";
import { userRowsOf } from "./rows";

// A fake sale service that records each MetricData call's metrics and filter
// cases, and answers every metric with an empty summary / no keys.
function recorder() {
  const calls: { ids: string[]; filters: string[] }[] = [];
  const client: MetricClient = {
    async metricSearch() {
      return { hasNext: false };
    },
    async metricData(req) {
      calls.push({ ids: [...req.metricIds], filters: req.filters.map((f) => String(f.f?.case)) });
      return { metricDatas: req.metricIds.map(() => ({ m: { case: "summary", value: {} } })), asOfUnix: 1n };
    },
  };
  return { clients: { sale: client, stock: client } as Clients, calls };
}

const scope = { from: "2026-12-01", to: "2026-12-14" };

describe("Analitik filters", () => {
  it("narrow each metric only by what it takes, and a product and a customer never go together @ANA-9", async () => {
    // the address: a product wins over a customer
    const params = new URLSearchParams("view=users&user=u1&product=p1&customer=c1");
    const f = readFilters((k) => params.get(k));
    expect(f).toEqual({ user: "u1", product: "p1", customer: "" });
    // picking one clears the other
    expect(withFilter(f, "customer", "c9")).toEqual({ user: "u1", product: "", customer: "c9" });
    expect(withFilter({ ...noFilters, customer: "c9" }, "product", "p2")).toEqual({ user: "", product: "p2", customer: "" });
    expect(withFilter(f, "user", "")).toEqual({ user: "", product: "p1", customer: "" });
    // written back without touching the view
    expect(setFilterParams(params, { user: "", product: "p1", customer: "" }).toString()).toBe("view=users&product=p1");

    // where the numbers come from, and what the page says it cannot narrow
    expect(basisOf(noFilters)).toEqual({ lines: false, tx: true, units: true, refunds: true, products: true });
    expect(basisOf({ ...noFilters, product: "p1" })).toEqual({ lines: true, tx: false, units: true, refunds: false, products: true });
    expect(basisOf({ ...noFilters, customer: "c1" })).toEqual({ lines: false, tx: true, units: false, refunds: true, products: false });
    expect(limitsOf({ user: "u1", product: "", customer: "" })).toEqual([]);
    expect(limitsOf({ user: "", product: "p1", customer: "" })).toEqual(["product"]);

    // each metric gets only the filters it supports
    const all = filterScope(scope, { user: "u1", product: "p1", customer: "" });
    expect(scopeFor(METRIC.items, all)).toEqual({ ...scope, user: "u1", product: "p1" });
    expect(scopeFor(METRIC.sales, all)).toEqual({ ...scope, user: "u1" });
    expect(scopeFor(METRIC.stock, all)).toEqual({ ...scope, product: "p1" });
    expect(narrows(METRIC.items, all)).toBe(true);
    expect(narrows(METRIC.sales, all)).toBe(false);
    expect(narrows(METRIC.refunds, filterScope(scope, { ...noFilters, customer: "c1" }))).toBe(true);
    expect(wireFilters({ ...scope, product: "p1", user: "u1", customer: "c1" }).map((x) => x.f?.case)).toEqual([
      "dateRangeFilter",
      "productFilter",
      "userFilter",
      "customerFilter",
    ]);

    // one call per set of filters the metrics take: Sales + Refunds by
    // cashier and customer together, Product sales by cashier alone
    const r = recorder();
    const withCustomer = filterScope(scope, { user: "u1", product: "", customer: "c1" });
    await loadSummary([METRIC.sales, METRIC.items, METRIC.refunds], withCustomer, r.clients);
    expect(r.calls).toHaveLength(2);
    expect(r.calls).toContainEqual({ ids: [METRIC.sales, METRIC.refunds], filters: ["dateRangeFilter", "userFilter", "customerFilter"] });
    expect(r.calls).toContainEqual({ ids: [METRIC.items], filters: ["dateRangeFilter", "userFilter"] });
    const r2 = recorder();
    await loadRows([METRIC.sales, METRIC.items], "user", ["u1", "u2"], filterScope(scope, { ...noFilters, product: "p1" }), r2.clients);
    expect(r2.calls).toContainEqual({ ids: [METRIC.items], filters: ["dateRangeFilter", "productFilter"] });
    expect(r2.calls).toContainEqual({ ids: [METRIC.sales], filters: ["dateRangeFilter"] });
  });

  it("refunds show beside the sales, and a product reads its own lines @ANA-10", () => {
    // the tiles: refunds with their count; a product's figures from its lines
    const t = totalsOf(
      { revenue: 1_000_000, cogs: 700_000, profit: 300_000, salesCount: 10 },
      { itemRevenue: 400_000, cogs: 250_000, grossProfit: 150_000, qtySold: 20 },
      10,
      { refundAmount: 90_000, refundCount: 2, restockedCount: 1 },
    );
    expect(t).toMatchObject({ sales: 1_000_000, tx: 10, items: 20, refunds: 90_000, refundCount: 2 });
    const lines = totalsOf(undefined, { itemRevenue: 400_000, cogs: 250_000, grossProfit: 150_000, qtySold: 20 }, 10, undefined, true);
    expect(lines).toEqual({ sales: 400_000, cost: 250_000, profit: 150_000, tx: 0, items: 20, perDay: 40_000, refunds: 0, refundCount: 0, service: 0 });

    // Harian rows carry the day's refunds (booked on the refund's day)
    const r = { start: { year: 2026, month: 12, day: 1 }, end: { year: 2026, month: 12, day: 2 } };
    const rows = bucketsOf(["2026-12-01", "2026-12-02"], "day", r, { "2026-12-01": { revenue: 500 } }, {}, { "2026-12-02": { refundAmount: 120 } });
    expect(rows.map((b) => [b.key, b.sales, b.refunds])).toEqual([
      ["2026-12-01", 500, 0],
      ["2026-12-02", 0, 120],
    ]);

    // Pengguna rows carry each cashier's refunds; with a product, the lines
    const users = userRowsOf(["u1"], { u1: { revenue: 900, salesCount: 3, profit: 200 } }, { u1: { itemRevenue: 300, grossProfit: 90, qtySold: 4 } }, new Map([["u1", "Dewi"]]), {
      u1: { refundAmount: 50 },
    });
    expect(users[0]).toMatchObject({ sales: 900, tx: 3, refunds: 50, avg: 300 });
    const byLines = userRowsOf(["u1"], {}, { u1: { itemRevenue: 300, grossProfit: 90, qtySold: 4 } }, new Map(), {}, true);
    expect(byLines[0]).toMatchObject({ sales: 300, profit: 90, tx: 0, avg: 0, items: 4 });
  });
});
