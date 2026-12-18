import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { MetricKeysSchema } from "@gen/metric_iface/v1/metric_pb";
import { SalesItemsMetricSchema, SalesMetricSchema } from "@gen/pos_iface/v1/sale_analytic_pb";

import { bodyOf, type Clients, loadRows, loadSummary, MAX_PAGE, type MetricClient, searchKeys, timeSpine } from "./metrics";

// A fake service: MetricData answers every asked key with revenue = the
// key's number (skipping keys in `skip`), MetricSearch pages through `ranked`.
function fakeSale(ranked: string[] = [], skip: string[] = []) {
  const calls = { data: [] as { keys: number; groupBy: number }[], search: [] as { offset: number; limit: number }[] };
  const client: MetricClient = {
    async metricSearch(req) {
      calls.search.push(req.page);
      const page = ranked.slice(req.page.offset, req.page.offset + req.page.limit);
      return {
        keys: create(MetricKeysSchema, { k: { case: "ids", value: { ids: page } } }),
        hasNext: ranked.length > req.page.offset + req.page.limit,
      };
    },
    async metricData(req) {
      const k = req.keys?.k;
      const keys = k?.case === "ids" ? (k.value.ids ?? []) : k?.case === "days" ? (k.value.days ?? []) : [];
      calls.data.push({ keys: keys.length, groupBy: req.groupBy });
      const metricDatas = req.metricIds.map((id) => {
        const schema = id === "metrics/sales/items" ? SalesItemsMetricSchema : SalesMetricSchema;
        if (keys.length === 0) return { m: { case: "summary", value: create(schema, { revenue: 500n, qtySold: 7n } as never) } };
        const items = Object.fromEntries(keys.filter((key) => !skip.includes(key)).map((key) => [key, create(schema, { revenue: BigInt(key.length), qtySold: 2n } as never)]));
        return { m: { case: "byKey", value: { items } } };
      });
      return { metricDatas, asOfUnix: 1000n };
    },
  };
  return { clients: { sale: client, stock: client } as Clients, calls };
}

const scope = { from: "2026-12-01", to: "2026-12-14" };

describe("lib/metrics", () => {
  it("fills any number of keys in chunks of the server's page, every key present @ANA-2", async () => {
    const keys = Array.from({ length: 450 }, (_, i) => `k${i}`);
    const { clients, calls } = fakeSale([], ["k3"]);
    const res = await loadRows(["metrics/sales"], "product", keys, scope, clients);
    expect(calls.data.map((c) => c.keys)).toEqual([MAX_PAGE, MAX_PAGE, 50]);
    expect(Object.keys(res.cells["metrics/sales"]!)).toHaveLength(450);
    expect(res.cells["metrics/sales"]!.k12).toEqual({ revenue: 3, cogs: 0, profit: 0, salesCount: 0, serviceFee: 0, discount: 0, serviceCharge: 0 });
    // A key the answer left out has no figures, not zeros.
    expect(res.cells["metrics/sales"]!.k3).toEqual({});
    expect(res.asOfUnix).toBe(1000);
  });

  it("ranks page after page until the end, and says when the list was cut @ANA-2", async () => {
    const ranked = Array.from({ length: 450 }, (_, i) => `p${i}`);
    const all = fakeSale(ranked);
    const done = await searchKeys("metrics/sales/items", "qty_sold", "product", scope, { max: 1000 }, all.clients);
    expect(done).toEqual({ keys: ranked, truncated: false });
    expect(all.calls.search).toEqual([
      { offset: 0, limit: 200 },
      { offset: 200, limit: 200 },
      { offset: 400, limit: 200 },
    ]);
    const cut = await searchKeys("metrics/sales/items", "qty_sold", "product", scope, { max: 300 }, fakeSale(ranked).clients);
    expect(cut.keys).toHaveLength(300);
    expect(cut.truncated).toBe(true);
  });

  it("reads a headline per metric and the numbers of a message", async () => {
    const { clients } = fakeSale();
    const res = await loadSummary(["metrics/sales", "metrics/sales/items"], scope, clients);
    expect(res.summary["metrics/sales"]!.revenue).toBe(500);
    expect(res.summary["metrics/sales/items"]!.qtySold).toBe(7);
    expect(bodyOf({ $typeName: "x", a: 3n, b: 2, c: "no" })).toEqual({ a: 3, b: 2 });
  });

  it("lists the periods of a range keyed by their first day (Monday weeks)", () => {
    expect(timeSpine("2026-12-02", "2026-12-15", "weekly")).toEqual(["2026-11-30", "2026-12-07", "2026-12-14"]);
    expect(timeSpine("2026-11-29", "2026-12-01", "monthly")).toEqual(["2026-11-01", "2026-12-01"]);
    expect(timeSpine("2026-12-14", "2026-12-15", "daily")).toEqual(["2026-12-14", "2026-12-15"]);
  });
});
