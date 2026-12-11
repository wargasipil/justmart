import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import {
  type MetricKeys,
  GroupType,
  MetricKeysSchema,
  SortType,
} from "../../gen/metric_iface/v1/metric_pb";
import {
  MetricDataSchema as SaleDataSchema,
  SalesItemsMetricByKeySchema,
  SalesItemsMetricSchema,
  SalesMetricByKeySchema,
  SalesMetricSchema,
} from "../../gen/pos_iface/v1/sale_analytic_pb";
import {
  MetricDataSchema as StockDataSchema,
  ReadyStockMetricByKeySchema,
  ReadyStockMetricSchema,
} from "../../gen/inventory_iface/v1/stock_analytic_pb";
import {
  type AnyMetricData,
  type MetricClient,
  type RowsRequest,
  type ServiceClients,
  loadHeadline,
  loadReport,
  loadRows,
  wireFilters,
} from "./provider";

// The provider's two steps against fake services that answer through the generated messages, so a body is read
// exactly as it comes off the wire (bigint figures, a `$typeName` per message).

const SALES = "metrics/sales";
const ITEMS = "metrics/sales/items";
const READY = "metrics/stock/ready";

const P1 = "0b3c2f6e-7a51-4c1e-9d2a-5f0e8c1b2a01";
const P2 = "1c4d3a7f-8b62-4d2f-8e3b-6a1f9d2c3b02";

type Logged = { service: string; rpc: "search" | "data"; req: Parameters<MetricClient["metricData"]>[0] & Partial<Parameters<MetricClient["metricSearch"]>[0]> };

function keyList(keys: unknown): string[] {
  const k = (keys as { k?: { case?: string; value?: { days?: string[]; ids?: string[] } } } | undefined)?.k;

  return k?.value?.days ?? k?.value?.ids ?? [];
}

/** A figure per key that differs per key, so a misplaced body is visible. */
const figure = (key: string, i: number) => BigInt(1000 * (i + 1) + key.length);

const SALE_ANSWER: Record<string, { summary: (n: bigint) => AnyMetricData; byKey: (keys: string[]) => AnyMetricData }> = {
  [SALES]: {
    summary: (n) => create(SaleDataSchema, { m: { case: "salesSummary", value: create(SalesMetricSchema, { revenue: n, salesCount: 3n }) } }),
    byKey: (keys) =>
      create(SaleDataSchema, {
        m: {
          case: "salesByKey",
          value: create(SalesMetricByKeySchema, {
            items: Object.fromEntries(keys.map((k, i) => [k, create(SalesMetricSchema, { revenue: figure(k, i), salesCount: 1n })])),
          }),
        },
      }),
  },
  [ITEMS]: {
    summary: (n) =>
      create(SaleDataSchema, { m: { case: "salesItemsSummary", value: create(SalesItemsMetricSchema, { itemRevenue: n, qtySold: 7n }) } }),
    byKey: (keys) =>
      create(SaleDataSchema, {
        m: {
          case: "salesItemsByKey",
          value: create(SalesItemsMetricByKeySchema, {
            items: Object.fromEntries(keys.map((k, i) => [k, create(SalesItemsMetricSchema, { itemRevenue: figure(k, i), qtySold: 2n })])),
          }),
        },
      }),
  },
};

const STOCK_ANSWER = {
  summary: (n: bigint) =>
    create(StockDataSchema, { m: { case: "readyStockSummary", value: create(ReadyStockMetricSchema, { units: n, value: 5n }) } }),
  byKey: (keys: string[]) =>
    create(StockDataSchema, {
      m: {
        case: "readyStockByKey",
        value: create(ReadyStockMetricByKeySchema, {
          items: Object.fromEntries(keys.map((k, i) => [k, create(ReadyStockMetricSchema, { units: figure(k, i), ongoing: 4n })])),
        }),
      },
    }),
};

interface Fakes {
  clients: ServiceClients;
  log: Logged[];
  /** Every event in order: rpc calls and onKeys. */
  events: string[];
}

function fakes(opts: {
  searchKeys?: MetricKeys;
  hasNext?: boolean;
  asOf?: { sale?: bigint; stock?: bigint };
  /** Keys a fill leaves out of its answer. */
  omit?: string[];
  /** Hold the search until this promise resolves. */
  searchGate?: Promise<void>;
} = {}): Fakes {
  const log: Logged[] = [];
  const events: string[] = [];
  const answerKeys = (req: Logged["req"]) => keyList(req.keys).filter((k) => !opts.omit?.includes(k));

  const service = (name: "sale" | "stock"): MetricClient => ({
    async metricSearch(req) {
      log.push({ service: name, rpc: "search", req: req as Logged["req"] });
      events.push(`${name}.search`);
      await opts.searchGate;
      return { keys: opts.searchKeys, hasNext: opts.hasNext ?? false };
    },
    async metricData(req) {
      log.push({ service: name, rpc: "data", req });
      const summary = req.groupBy === GroupType.SUMMARY;
      events.push(`${name}.data.${summary ? "summary" : "rows"}`);

      const metricDatas = req.metricIds.map((id, i) => {
        if (name === "stock") return summary ? STOCK_ANSWER.summary(100n + BigInt(i)) : STOCK_ANSWER.byKey(answerKeys(req));
        return summary ? SALE_ANSWER[id]!.summary(500n + BigInt(i)) : SALE_ANSWER[id]!.byKey(answerKeys(req));
      });

      return { metricDatas, asOfUnix: opts.asOf?.[name] ?? 0n };
    },
  });

  return { clients: { sale: service("sale"), stock: service("stock") }, log, events };
}

function rows(over: Partial<RowsRequest>): RowsRequest {
  return {
    groupBy: "daily",
    metricIds: [SALES],
    filters: { from: "2026-12-01", to: "2026-12-10" },
    sort: { by: "key", dir: "desc" },
    page: 0,
    pageSize: 4,
    ...over,
  };
}

const idKeys = (...ids: string[]) => create(MetricKeysSchema, { k: { case: "ids", value: { ids } } });

describe("a time group sorted by its period", () => {
  it("asks no search: the browser lists the periods, newest first, and the service fills them", async () => {
    const f = fakes();
    const res = await loadRows(rows({}), undefined, f.clients);

    expect(f.log.filter((c) => c.rpc === "search")).toEqual([]);
    expect(res.keys).toEqual(["2026-12-10", "2026-12-09", "2026-12-08", "2026-12-07"]);
    expect(res.hasNext).toBe(true);

    const fill = f.log.find((c) => c.rpc === "data")!;
    expect(fill.req.groupBy).toBe(GroupType.DAILY);
    expect(keyList(fill.req.keys)).toEqual(res.keys);
    expect(fill.req.metricIds).toEqual([SALES]);
  });

  it("pages through the spine: the last page says no other follows", async () => {
    const f = fakes();
    const last = await loadRows(rows({ page: 2 }), undefined, f.clients);

    expect(last.keys).toEqual(["2026-12-02", "2026-12-01"]);
    expect(last.hasNext).toBe(false);

    const oldestFirst = await loadRows(rows({ sort: { by: "key", dir: "asc" } }), undefined, f.clients);
    expect(oldestFirst.keys[0]).toBe("2026-12-01");
  });

  it("says no other page follows when the last page is exactly full", async () => {
    const f = fakes();
    const filters = { from: "2026-12-01", to: "2026-12-08" }; // 8 days, 2 pages of 4

    expect((await loadRows(rows({ filters, page: 0 }), undefined, f.clients)).hasNext).toBe(true);
    const last = await loadRows(rows({ filters, page: 1 }), undefined, f.clients);
    expect(last.keys).toEqual(["2026-12-04", "2026-12-03", "2026-12-02", "2026-12-01"]);
    expect(last.hasNext).toBe(false);
  });

  it("keys a week by its Monday, even before the range starts", async () => {
    const f = fakes();
    const res = await loadRows(rows({ groupBy: "weekly", filters: { from: "2026-12-09", to: "2026-12-22" } }), undefined, f.clients);

    expect(res.keys).toEqual(["2026-12-21", "2026-12-14", "2026-12-07"]);
    expect(res.hasNext).toBe(false);
  });
});

describe("a table ranked by a field", () => {
  const req = rows({
    groupBy: "product",
    metricIds: [ITEMS, READY],
    sort: { by: "field", metricId: READY, field: "units", dir: "asc" },
    page: 1,
    pageSize: 2,
  });

  it("searches once, on the service owning the sorted field, at the page's offset", async () => {
    const f = fakes({ searchKeys: idKeys(P1, P2), hasNext: true });
    const res = await loadRows(req, undefined, f.clients);

    const searches = f.log.filter((c) => c.rpc === "search");
    expect(searches).toHaveLength(1);
    expect(searches[0]!.service).toBe("stock");
    expect(searches[0]!.req).toMatchObject({
      groupBy: GroupType.PRODUCT,
      sort: { metricId: READY, field: "units", sortType: SortType.ASC },
      page: { offset: 2, limit: 2 },
    });
    expect(res.keys).toEqual([P1, P2]);
    expect(res.hasNext).toBe(true);
  });

  it("has every service fill the same keys, each with its own metrics", async () => {
    const f = fakes({ searchKeys: idKeys(P1, P2) });
    const res = await loadRows(req, undefined, f.clients);

    const fills = f.log.filter((c) => c.rpc === "data");
    expect(fills.map((c) => [c.service, c.req.metricIds, keyList(c.req.keys)])).toEqual([
      ["sale", [ITEMS], [P1, P2]],
      ["stock", [READY], [P1, P2]],
    ]);
    // Bodies by proto field name, as numbers, under the right metric and key.
    expect(res.cells[ITEMS]![P2]).toMatchObject({ item_revenue: 2036, qty_sold: 2, cogs: 0 });
    expect(res.cells[READY]![P1]).toMatchObject({ units: 1036, ongoing: 4, expiring_value: 0 });
  });

  it("hears the keys before any fill is asked, so names resolve beside the figures", async () => {
    const f = fakes({ searchKeys: idKeys(P1, P2) });
    await loadRows(req, (group, keys) => f.events.push(`onKeys ${group} ${keys.length}`), f.clients);

    expect(f.events).toEqual(["stock.search", "onKeys product 2", "sale.data.rows", "stock.data.rows"]);
  });

  it("leaves a key the answer did not carry without figures (absent), never zeros", async () => {
    const f = fakes({ searchKeys: idKeys(P1, P2), omit: [P2] });
    const res = await loadRows(req, undefined, f.clients);

    expect(res.keys).toEqual([P1, P2]);
    expect(res.cells[ITEMS]![P2]).toEqual({});
    expect(res.cells[READY]![P2]).toEqual({});
  });

  it("keeps the walk-in customer row, keyed \"\"", async () => {
    const f = fakes({ searchKeys: idKeys(P1, "") });
    const res = await loadRows(
      rows({ groupBy: "customer", sort: { by: "field", metricId: SALES, field: "revenue", dir: "desc" } }),
      undefined,
      f.clients,
    );

    expect(res.keys).toEqual([P1, ""]);
    expect(res.cells[SALES]![""]).toMatchObject({ revenue: 2000, sales_count: 1 });
  });

  it("asks no fill when the page is empty", async () => {
    const f = fakes({ searchKeys: idKeys() });
    const res = await loadRows(req, undefined, f.clients);

    expect(f.log.filter((c) => c.rpc === "data")).toEqual([]);
    expect(res).toMatchObject({ keys: [], hasNext: false, cells: { [ITEMS]: {}, [READY]: {} } });
  });

  it("asks nothing when the sort names a metric that is not chosen", async () => {
    const f = fakes({ searchKeys: idKeys(P1) });
    const res = await loadRows({ ...req, metricIds: [ITEMS] }, undefined, f.clients);

    expect(f.log).toEqual([]);
    expect(res.keys).toEqual([]);
  });
});

describe("the headline", () => {
  it("is every chosen metric grouped by SUMMARY, one call per service, with no keys", async () => {
    const f = fakes({ asOf: { sale: 1_800_000_100n, stock: 1_800_000_050n } });
    const head = await loadHeadline({ groupBy: "product", metricIds: [ITEMS, READY], filters: { from: "2026-12-01", to: "2026-12-10" } }, f.clients);

    expect(f.log.map((c) => [c.service, c.rpc, c.req.groupBy, c.req.metricIds, c.req.keys])).toEqual([
      ["sale", "data", GroupType.SUMMARY, [ITEMS], undefined],
      ["stock", "data", GroupType.SUMMARY, [READY], undefined],
    ]);
    expect(head.summary[ITEMS]).toMatchObject({ item_revenue: 500, qty_sold: 7 });
    expect(head.summary[READY]).toMatchObject({ units: 100, value: 5 });
    expect(head.asOfUnix).toBe(1_800_000_050); // the oldest service
  });

  it("is asked before the search answers", async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const f = fakes({ searchKeys: idKeys(P1), searchGate: gate });

    const report = loadReport(
      rows({ groupBy: "product", metricIds: [ITEMS], sort: { by: "field", metricId: ITEMS, field: "item_revenue", dir: "desc" } }),
      undefined,
      f.clients,
    );
    await Promise.resolve();

    expect(f.events).toEqual(["sale.data.summary", "sale.search"]);
    open();
    const res = await report;
    expect(res.keys).toEqual([P1]);
    expect(res.summary[ITEMS]).toMatchObject({ item_revenue: 500 });
  });

  it("asks only the metrics the group can read (an old link may name more)", async () => {
    const f = fakes();
    await loadHeadline({ groupBy: "user", metricIds: [SALES, READY], filters: { from: "2026-12-01", to: "2026-12-10" } }, f.clients);

    expect(f.log.map((c) => c.service)).toEqual(["sale"]);
  });
});

describe("as of", () => {
  it("is the oldest time of every answer; a service with nothing folded yet says nothing", async () => {
    const f = fakes({ asOf: { sale: 1_800_000_300n, stock: 0n } });
    const res = await loadReport(rows({ metricIds: [SALES, READY] }), undefined, f.clients);

    expect(res.asOfUnix).toBe(1_800_000_300);

    const none = await loadReport(rows({}), undefined, fakes().clients);
    expect(none.asOfUnix).toBeUndefined();
  });
});

describe("a broken answer", () => {
  it("fails loudly rather than filing one metric's figures under another's columns", async () => {
    const f = fakes();
    const swapped: MetricClient = {
      metricSearch: f.clients.sale!.metricSearch,
      metricData: async (req) => {
        const res = await f.clients.sale!.metricData(req);
        return { ...res, metricDatas: [...res.metricDatas].reverse() };
      },
    };

    await expect(
      loadHeadline({ groupBy: "daily", metricIds: [SALES, ITEMS], filters: { from: "2026-12-01", to: "2026-12-01" } }, { sale: swapped }),
    ).rejects.toThrow(/metrics\/sales: the headline answered pos_iface.v1.SalesItemsMetric/);
  });
});

describe("filters on the wire", () => {
  it("always carry the range, and an entity filter only when set", () => {
    expect(wireFilters({ from: "2026-12-01", to: "2026-12-31" })).toEqual([
      { f: { case: "dateRangeFilter", value: { dateMin: "2026-12-01", dateMax: "2026-12-31" } } },
    ]);
    expect(wireFilters({ from: "2026-12-01", to: "2026-12-31", product: P1, user: P2, customer: P1, accounts: [] }).map((f) => f.f?.case)).toEqual([
      "dateRangeFilter",
      "productFilter",
      "userFilter",
      "customerFilter",
    ]);
    expect(wireFilters({ from: "2026-12-01", to: "2026-12-31", accounts: [P1, P2] })[1]).toEqual({
      f: { case: "accountFilter", value: { accountIds: [P1, P2] } },
    });
  });
});
