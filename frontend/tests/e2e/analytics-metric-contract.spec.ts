import fs from "node:fs";
import path from "node:path";

import type { APIRequestContext } from "@playwright/test";

import { expect, OWNER, test } from "./_helpers";

// Analytics revamp, steps 1-4: the metric contract + framework (backend only).
//
// SaleAnalyticService (metrics/sales, metrics/sales/items) and
// StockAnalyticService (metrics/stock/ready) each expose MetricSearch and
// MetricData. A request that does not fit what the asked metrics declare is
// InvalidArgument. A request that fits is SERVED by both services: the sale
// service since step 3, the stock service since step 4 (figures from the
// report tables; analytics-sale-report*.spec.ts and
// analytics-stock-report*.spec.ts test the figures themselves). Nothing is on
// screen yet, so every test drives the real binary over Connect JSON, through
// the real interceptor.
//
// "Accepted" below therefore means "passed validation and served": ok, never
// invalid_argument (and no longer unimplemented on the stock service).

const SALE = "pos_iface.v1.SaleAnalyticService";
const STOCK = "inventory_iface.v1.StockAnalyticService";
const SALES = "metrics/sales";
const ITEMS = "metrics/sales/items";
const READY = "metrics/stock/ready";

// Well-formed UUIDs. Validation only checks the shape; no row is read yet.
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CUSTOMER_ID = "22222222-2222-4222-8222-222222222222";
const PRODUCT_ID = "33333333-3333-4333-8333-333333333333";

type Rpc = { proc: string; status: number; code: string; message: string; body: Record<string, unknown> };

async function rpc(request: APIRequestContext, token: string | null, proc: string, body: unknown): Promise<Rpc> {
  const res = await request.post(`/api/${proc}`, {
    data: body,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { raw: text };
  }
  return {
    proc,
    status: res.status(),
    code: res.ok() ? "ok" : String(parsed.code ?? `http_${res.status()}`),
    message: String(parsed.message ?? ""),
    body: parsed,
  };
}

async function login(request: APIRequestContext, email: string, password: string): Promise<string> {
  const r = await rpc(request, null, "user_iface.v1.AuthService/Login", { email, password });
  expect(r.code, `login ${email}: ${r.message}`).toBe("ok");
  const token = String(r.body.accessToken ?? "");
  expect(token, `login ${email} returns an access token`).not.toBe("");
  return token;
}

let ownerTokenCache: string | null = null;
/**
 * The owner's access token. Read from the storage state global.setup just wrote (no extra Login): a failing test
 * restarts the worker and drops module state, and re-logging-in after each failure would trip the login limiter
 * (5 per email) and turn one real failure into a cascade of "too many login attempts".
 */
async function ownerToken(request: APIRequestContext): Promise<string> {
  if (ownerTokenCache) return ownerTokenCache;
  const info = test.info();
  const state = info.project.use.storageState;
  if (typeof state === "string") {
    try {
      const file = path.resolve(path.dirname(info.config.configFile ?? "."), state);
      const json = JSON.parse(fs.readFileSync(file, "utf8")) as {
        origins?: Array<{ localStorage?: Array<{ name: string; value: string }> }>;
      };
      for (const origin of json.origins ?? []) {
        for (const item of origin.localStorage ?? []) {
          if (item.name === "justmart_access_token" && item.value) ownerTokenCache = item.value;
        }
      }
    } catch {
      // fall through to a real login
    }
  }
  ownerTokenCache ??= await login(request, OWNER.email, OWNER.password);
  return ownerTokenCache;
}

// ---- request builders (proto3 JSON) -------------------------------------------------------------

const range = (dateMin: string, dateMax: string) => ({ dateRangeFilter: { dateMin, dateMax } });
const userF = (userId = USER_ID) => ({ userFilter: { userId } });
const customerF = (customerId = CUSTOMER_ID) => ({ customerFilter: { customerId } });
const productF = (productId = PRODUCT_ID) => ({ productFilter: { productId } });
const DEC = [range("2026-12-01", "2026-12-31")];
const ids = (...v: string[]) => ({ ids: { ids: v } });
const days = (...v: string[]) => ({ days: { days: v } });

type SearchOpts = {
  group?: string;
  filters?: unknown[];
  sort?: { metricId: string; field: string; sortType?: string };
  page?: { offset?: number; limit?: number } | null;
};
function searchBody(o: SearchOpts = {}, defaultMetric = SALES, defaultField = "revenue") {
  const body: Record<string, unknown> = {
    groupBy: o.group ?? "GROUP_TYPE_USER",
    filters: o.filters ?? DEC,
    sort: o.sort ?? { metricId: defaultMetric, field: defaultField, sortType: "SORT_TYPE_DESC" },
  };
  if (o.page !== null) body.page = o.page ?? { offset: 0, limit: 25 };
  return body;
}

type DataOpts = { group?: string; filters?: unknown[]; keys?: unknown; metrics?: string[] };
function dataBody(o: DataOpts = {}, defaultMetrics = [SALES]) {
  const body: Record<string, unknown> = {
    groupBy: o.group ?? "GROUP_TYPE_SUMMARY",
    filters: o.filters ?? DEC,
    metricIds: o.metrics ?? defaultMetrics,
  };
  if (o.keys !== undefined) body.keys = o.keys;
  return body;
}

function namesMetric(id: string): RegExp {
  // "metrics/sales" must not be satisfied by "metrics/sales/items".
  return new RegExp(`${id.replace(/[/]/g, "\\/")}(?![/\\w])`);
}

/** What a request that passed validation gets: figures, from either service (the stock service since step 4). */
function acceptedCode(_proc: string): string {
  return "ok";
}

/** Validation passed: the service answers 200 with its keys / figures (never Unimplemented any more). */
function expectAccepted(r: Rpc, why: string, metricId?: string) {
  const want = acceptedCode(r.proc);
  expect(r.code, `${why} must pass validation and be served (${r.proc}); got ${r.code}: ${r.message}`).toBe(want);
  if (r.code !== "ok" && metricId) expect(r.message, `${why}: names the metric`).toMatch(namesMetric(metricId));
  if (want === "ok") {
    if (r.proc.endsWith("/MetricSearch")) {
      expect(typeof r.body.hasNext === "undefined" || typeof r.body.hasNext === "boolean", `${why}: hasNext`).toBe(true);
    } else {
      expect(Array.isArray(r.body.metricDatas), `${why}: metricDatas`).toBe(true);
      expect(Number(r.body.asOfUnix ?? 0), `${why}: asOfUnix`).toBeGreaterThan(0);
    }
  }
}

function expectInvalid(r: Rpc, why: string) {
  expect(r.code, `${why} must be invalid_argument; got ${r.code}: ${r.message}`).toBe("invalid_argument");
}

// -------------------------------------------------------------------------------------------------

test.describe("analytics metric contract (SaleAnalyticService / StockAnalyticService)", () => {
  test("1. the real binary boots with every metric well-formed and both analytic services mounted", async ({
    request,
  }) => {
    // App.Boot runs metric.ValidateDescriptors() over every proto registered in the binary and refuses to start
    // on a malformed metric; a server that answers /healthz got through Boot.
    const health = await request.get("/healthz");
    expect(health.ok()).toBe(true);

    const token = await ownerToken(request);
    // Each procedure is mounted (an unmounted one would be 404 / unimplemented without the metric's name).
    expectAccepted(await rpc(request, token, `${SALE}/MetricSearch`, searchBody()), "sale MetricSearch", SALES);
    expectAccepted(await rpc(request, token, `${SALE}/MetricData`, dataBody()), "sale MetricData", SALES);
    expectAccepted(
      await rpc(request, token, `${STOCK}/MetricSearch`, searchBody({ group: "GROUP_TYPE_PRODUCT" }, READY, "units")),
      "stock MetricSearch",
      READY,
    );
    expectAccepted(await rpc(request, token, `${STOCK}/MetricData`, dataBody({}, [READY])), "stock MetricData", READY);
  });

  test("2. MetricSearch for metrics/sales refuses what the metric does not declare", async ({ request }) => {
    const token = await ownerToken(request);
    const search = (o: SearchOpts) => rpc(request, token, `${SALE}/MetricSearch`, searchBody(o));

    // The control: the same request, well-formed, passes.
    expectAccepted(await search({}), "a fitting search", SALES);

    expectInvalid(await search({ group: "GROUP_TYPE_SUMMARY" }), "grouped by SUMMARY (a headline is never searched)");
    expectInvalid(await search({ group: "GROUP_TYPE_PRODUCT" }), "grouped by PRODUCT (Sales has no product rows)");
    expectInvalid(await search({ group: "GROUP_TYPE_ACCOUNT" }), "grouped by ACCOUNT");
    expectInvalid(await search({ group: "GROUP_TYPE_UNSPECIFIED" }), "no group");
    expectInvalid(await search({ filters: [...DEC, productF()] }), "filtered by product");
    expectInvalid(await search({ filters: [] }), "no date range");
    expectInvalid(await search({ filters: [userF()] }), "a user filter but no date range");
    expectInvalid(
      await search({ sort: { metricId: SALES, field: "item_revenue" } }),
      "sorted by a field of metrics/sales/items, not of Sales",
    );
    expectInvalid(await search({ sort: { metricId: SALES, field: "margin" } }), "sorted by a field no metric has");
    expectInvalid(await search({ sort: { metricId: READY, field: "units" } }), "sorted by the stock service's metric");
    expectInvalid(await search({ page: { offset: 0, limit: 0 } }), "a page of 0");
    expectInvalid(await search({ page: { offset: 0, limit: 201 } }), "a page of 201");
    expectInvalid(await search({ page: { offset: -1, limit: 25 } }), "a negative offset");
    expectInvalid(await search({ page: null }), "no page");

    // The boundaries just inside the rules pass.
    expectAccepted(await search({ page: { offset: 0, limit: 1 } }), "a page of 1");
    expectAccepted(await search({ page: { offset: 400, limit: 200 } }), "a page of 200");
    for (const g of ["GROUP_TYPE_DAILY", "GROUP_TYPE_WEEKLY", "GROUP_TYPE_MONTHLY", "GROUP_TYPE_YEARLY", "GROUP_TYPE_CUSTOMER"]) {
      expectAccepted(await search({ group: g }), `grouped by ${g}`);
    }
    for (const field of ["revenue", "cogs", "profit", "sales_count", "service_fee", "discount"]) {
      expectAccepted(
        await search({ sort: { metricId: SALES, field, sortType: "SORT_TYPE_ASC" } }),
        `sorted by ${field}`,
      );
    }
    expectAccepted(await search({ filters: [...DEC, userF(), customerF()] }), "user + customer filters");

    // The product sales metric: the mirror image (product yes, customer no).
    const items = (o: SearchOpts) =>
      search({ sort: { metricId: ITEMS, field: "qty_sold", sortType: "SORT_TYPE_DESC" }, ...o });
    expectAccepted(await items({ group: "GROUP_TYPE_PRODUCT", filters: [...DEC, productF()] }), "items by product", ITEMS);
    expectInvalid(await items({ group: "GROUP_TYPE_CUSTOMER" }), "items grouped by CUSTOMER");
    expectInvalid(await items({ filters: [...DEC, customerF()] }), "items filtered by customer");

    // The stock metric through its own service: no user/customer rows or filters, and no sale metric.
    const stock = (o: SearchOpts) =>
      rpc(request, token, `${STOCK}/MetricSearch`, searchBody({ group: "GROUP_TYPE_PRODUCT", ...o }, READY, "units"));
    expectAccepted(await stock({ filters: [...DEC, productF()] }), "stock by product", READY);
    expectInvalid(await stock({ group: "GROUP_TYPE_USER" }), "stock grouped by USER");
    expectInvalid(await stock({ group: "GROUP_TYPE_SUMMARY" }), "stock grouped by SUMMARY");
    expectInvalid(await stock({ filters: [...DEC, userF()] }), "stock filtered by user");
    expectInvalid(await stock({ filters: [] }), "stock with no date range");
    expectInvalid(await stock({ sort: { metricId: SALES, field: "revenue" } }), "a sale metric on the stock service");
  });

  test("3. MetricData for metrics/sales + metrics/sales/items: filters and groups must fit EVERY asked metric", async ({
    request,
  }) => {
    const token = await ownerToken(request);
    const data = (o: DataOpts) => rpc(request, token, `${SALE}/MetricData`, dataBody(o));
    const both = [SALES, ITEMS];
    const bothReversed = [ITEMS, SALES];

    // Controls: what both declare passes, in either order.
    expectAccepted(await data({ metrics: both, filters: [...DEC, userF()] }), "both, user filter");
    expectAccepted(await data({ metrics: bothReversed, filters: [...DEC, userF()] }), "both reversed, user filter");
    expectAccepted(await data({ metrics: both, group: "GROUP_TYPE_USER", keys: ids(USER_ID) }), "both by USER");
    expectAccepted(await data({ metrics: both, group: "GROUP_TYPE_DAILY", keys: days("2026-12-01") }), "both DAILY");
    // Customer is fine for Sales alone, so the refusals below are about the combination.
    expectAccepted(await data({ metrics: [SALES], filters: [...DEC, customerF()] }), "Sales alone by customer");
    expectAccepted(
      await data({ metrics: [SALES], group: "GROUP_TYPE_CUSTOMER", keys: ids(CUSTOMER_ID) }),
      "Sales alone grouped by customer",
    );

    for (const metrics of [both, bothReversed]) {
      const tag = metrics.join(" + ");
      expectInvalid(await data({ metrics, filters: [...DEC, customerF()] }), `${tag} filtered by customer`);
      expectInvalid(
        await data({ metrics, group: "GROUP_TYPE_CUSTOMER", keys: ids(CUSTOMER_ID) }),
        `${tag} grouped by customer`,
      );
      expectInvalid(await data({ metrics, group: "GROUP_TYPE_CUSTOMER" }), `${tag} grouped by customer, no keys`);
      expectInvalid(await data({ metrics, filters: [...DEC, productF()] }), `${tag} filtered by product`);
      expectInvalid(
        await data({ metrics, group: "GROUP_TYPE_PRODUCT", keys: ids(PRODUCT_ID) }),
        `${tag} grouped by product`,
      );
    }
    // A metric the service does not serve, or one asked twice.
    expectInvalid(await data({ metrics: [SALES, READY] }), "a stock metric on the sale service");
    expectInvalid(await data({ metrics: [SALES, SALES] }), "a metric asked twice");
    expectInvalid(await data({ metrics: [] }), "no metric");
    expectInvalid(await data({ metrics: both, filters: [] }), "no date range");
  });

  test('4. CUSTOMER-grouped MetricData accepts the walk-in key ""; USER does not', async ({ request }) => {
    const token = await ownerToken(request);
    const data = (o: DataOpts) => rpc(request, token, `${SALE}/MetricData`, dataBody(o));

    expectAccepted(await data({ group: "GROUP_TYPE_CUSTOMER", keys: ids("") }), 'CUSTOMER key ""', SALES);
    expectAccepted(
      await data({ group: "GROUP_TYPE_CUSTOMER", keys: ids(CUSTOMER_ID, "") }),
      'CUSTOMER keys [id, ""]',
      SALES,
    );
    expectAccepted(
      await data({ group: "GROUP_TYPE_CUSTOMER", filters: [...DEC, userF()], keys: ids("", CUSTOMER_ID) }),
      'CUSTOMER keys ["", id] with a user filter',
    );

    expectInvalid(await data({ group: "GROUP_TYPE_USER", keys: ids("") }), 'USER key ""');
    expectInvalid(await data({ group: "GROUP_TYPE_USER", keys: ids(USER_ID, "") }), 'USER keys [id, ""]');
    expectInvalid(
      await data({ group: "GROUP_TYPE_PRODUCT", keys: ids(""), metrics: [ITEMS] }),
      'PRODUCT key "" (Product sales)',
    );
    expectInvalid(await data({ group: "GROUP_TYPE_CUSTOMER", keys: ids("", "") }), 'CUSTOMER key "" twice');
    expectInvalid(await data({ group: "GROUP_TYPE_CUSTOMER", keys: ids("walk-in") }), "CUSTOMER key that is not an id");
    expectInvalid(
      await rpc(request, token, `${STOCK}/MetricData`, dataBody({ group: "GROUP_TYPE_PRODUCT", keys: ids("") }, [READY])),
      'stock PRODUCT key ""',
    );
  });

  test("5. WEEKLY/MONTHLY keys must be the first day of their period; a week cut by the range is accepted", async ({
    request,
  }) => {
    const token = await ownerToken(request);
    const data = (o: DataOpts) => rpc(request, token, `${SALE}/MetricData`, dataBody(o));
    const weekly = (...k: string[]) => data({ group: "GROUP_TYPE_WEEKLY", keys: days(...k) });
    const monthly = (filters: unknown[], ...k: string[]) => data({ group: "GROUP_TYPE_MONTHLY", filters, keys: days(...k) });

    // 2026-11-30 is a Monday, before date_min 2026-12-01: the week the range cuts.
    expectAccepted(await weekly("2026-11-30"), "WEEKLY Monday before date_min", SALES);
    expectAccepted(await weekly("2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"), "every week of Dec");
    expectInvalid(await weekly("2026-12-02"), "WEEKLY key on a Wednesday");
    expectInvalid(await weekly("2026-12-06"), "WEEKLY key on a Sunday");
    expectInvalid(await weekly("2026-12-01"), "WEEKLY key on a Tuesday (date_min itself)");
    expectInvalid(await weekly("2026-11-30", "2026-12-09"), "one good Monday and one Wednesday");

    expectAccepted(await monthly(DEC, "2026-12-01"), "MONTHLY 1st", SALES);
    expectAccepted(
      await monthly([range("2026-11-15", "2027-01-10")], "2026-11-01", "2026-12-01", "2027-01-01"),
      "MONTHLY 1st before date_min (a month cut by the range)",
    );
    expectInvalid(await monthly(DEC, "2026-12-15"), "MONTHLY key on the 15th");
    expectInvalid(await monthly(DEC, "2026-12-31"), "MONTHLY key on the last day");

    expectAccepted(await data({ group: "GROUP_TYPE_YEARLY", keys: days("2026-01-01") }), "YEARLY Jan 1st");
    expectInvalid(await data({ group: "GROUP_TYPE_YEARLY", keys: days("2026-12-01") }), "YEARLY key on Dec 1st");
    expectAccepted(await data({ group: "GROUP_TYPE_DAILY", keys: days("2026-12-02", "2026-12-06") }), "DAILY any day");
    expectInvalid(await data({ group: "GROUP_TYPE_DAILY", keys: days("2026-13-01") }), "DAILY key that is not a day");
    expectInvalid(await data({ group: "GROUP_TYPE_WEEKLY", keys: ids(USER_ID) }), "WEEKLY keyed by ids");
    expectInvalid(await data({ group: "GROUP_TYPE_USER", keys: days("2026-11-30") }), "USER keyed by days");

    // The same rule on the stock service.
    const stock = (group: string, ...k: string[]) =>
      rpc(request, token, `${STOCK}/MetricData`, dataBody({ group, keys: days(...k) }, [READY]));
    expectAccepted(await stock("GROUP_TYPE_WEEKLY", "2026-11-30"), "stock WEEKLY Monday before date_min", READY);
    expectInvalid(await stock("GROUP_TYPE_WEEKLY", "2026-12-02"), "stock WEEKLY Wednesday");
    expectInvalid(await stock("GROUP_TYPE_MONTHLY", "2026-12-15"), "stock MONTHLY 15th");
  });

  test("6. the date range: 366 days accepted, 367 refused, backwards or malformed refused", async ({ request }) => {
    const token = await ownerToken(request);
    const viaSearch = (min: string, max: string) =>
      rpc(request, token, `${SALE}/MetricSearch`, searchBody({ group: "GROUP_TYPE_DAILY", filters: [range(min, max)] }));
    const viaData = (min: string, max: string) =>
      rpc(request, token, `${SALE}/MetricData`, dataBody({ filters: [range(min, max)] }));
    const viaStock = (min: string, max: string) =>
      rpc(request, token, `${STOCK}/MetricData`, dataBody({ filters: [range(min, max)] }, [READY]));

    for (const [name, call] of [
      ["sale MetricSearch", viaSearch],
      ["sale MetricData", viaData],
      ["stock MetricData", viaStock],
    ] as const) {
      expectAccepted(await call("2024-01-01", "2024-12-31"), `${name}: 366 days (leap 2024)`);
      expectAccepted(await call("2025-01-01", "2026-01-01"), `${name}: 366 days across a non-leap year`);
      expectAccepted(await call("2026-12-09", "2026-12-09"), `${name}: one day`);
      expectAccepted(await call("2024-02-29", "2024-03-01"), `${name}: a real leap day`);
      expectInvalid(await call("2024-01-01", "2025-01-01"), `${name}: 367 days`);
      expectInvalid(await call("2025-01-01", "2026-01-02"), `${name}: 367 days (non-leap)`);
      expectInvalid(await call("2026-12-31", "2026-12-01"), `${name}: backwards`);
      expectInvalid(await call("2026-02-30", "2026-03-01"), `${name}: 2026-02-30 as date_min`);
      expectInvalid(await call("2026-02-01", "2026-02-30"), `${name}: 2026-02-30 as date_max`);
      expectInvalid(await call("2025-02-29", "2025-03-01"), `${name}: 2025-02-29 (not a leap year)`);
      expectInvalid(await call("2026-2-01", "2026-12-01"), `${name}: unpadded month`);
      expectInvalid(await call("2026/12/01", "2026/12/31"), `${name}: slashes`);
      expectInvalid(await call("2026-12-01", ""), `${name}: empty date_max`);
      expectInvalid(await call("", "2026-12-01"), `${name}: empty date_min`);
    }
    // At most one date range.
    expectInvalid(
      await rpc(request, token, `${SALE}/MetricData`, dataBody({ filters: [...DEC, range("2026-11-01", "2026-11-30")] })),
      "two date ranges",
    );
  });

  test("7. a valid request is SERVED by both services (figures, every asked key, in the asked order)", async ({
    request,
  }) => {
    const token = await ownerToken(request);

    // The sale service answers 200 with figures.
    const search = await rpc(request, token, `${SALE}/MetricSearch`, searchBody());
    expectAccepted(search, "sale MetricSearch by USER");
    expect(search.status).toBe(200);
    const keys = (search.body.keys ?? {}) as Record<string, unknown>;
    expect(keys, "USER keys are ids, never days").not.toHaveProperty("days");
    const itemSearch = await rpc(
      request,
      token,
      `${SALE}/MetricSearch`,
      searchBody({ group: "GROUP_TYPE_MONTHLY", sort: { metricId: ITEMS, field: "item_revenue" } }),
    );
    expectAccepted(itemSearch, "sale MetricSearch by MONTHLY on items");
    expect((itemSearch.body.keys ?? {}) as Record<string, unknown>, "MONTHLY keys are days").not.toHaveProperty("ids");

    for (const metrics of [
      [SALES, ITEMS],
      [ITEMS, SALES],
    ]) {
      const r = await rpc(request, token, `${SALE}/MetricData`, dataBody({ metrics }));
      expectAccepted(r, `sale MetricData SUMMARY ${metrics.join(" + ")}`);
      const datas = r.body.metricDatas as Array<Record<string, unknown>>;
      const cases = datas.map((d) => Object.keys(d));
      expect(cases, "one answer per metric, in the asked order, as its SUMMARY case").toEqual(
        metrics.map((mid) => [mid === SALES ? "salesSummary" : "salesItemsSummary"]),
      );
      expect(Math.abs(Date.now() / 1000 - Number(r.body.asOfUnix)), "as_of is about now").toBeLessThan(60);
    }

    // Every asked key comes back, all zero when nothing matched (a user that never sold, the walk-in row of a
    // month with no sales, days far in the future).
    const byKey = async (body: unknown, kase: string, want: string[]) => {
      const r = await rpc(request, token, `${SALE}/MetricData`, body);
      expectAccepted(r, `sale MetricData ${JSON.stringify(body)}`);
      const d = (r.body.metricDatas as Array<Record<string, { items?: Record<string, Record<string, unknown>> }>>)[0];
      expect(Object.keys(d), "the by-key case").toEqual([kase]);
      const items = d[kase].items ?? {};
      expect(Object.keys(items).sort(), "every asked key, only those").toEqual([...want].sort());
      return items;
    };
    const nobody = await byKey(dataBody({ group: "GROUP_TYPE_USER", keys: ids(USER_ID) }), "salesByKey", [USER_ID]);
    expect(nobody[USER_ID], "a user with no sales: all zero (proto JSON omits zeros)").toEqual({});
    const future = [range("2030-03-01", "2030-03-31")];
    const walkIn = await byKey(
      dataBody({ group: "GROUP_TYPE_CUSTOMER", filters: future, keys: ids("", CUSTOMER_ID), metrics: [SALES] }),
      "salesByKey",
      ["", CUSTOMER_ID],
    );
    expect(walkIn[""]).toEqual({});
    expect(walkIn[CUSTOMER_ID]).toEqual({});
    const futureDays = await byKey(
      dataBody({ group: "GROUP_TYPE_DAILY", filters: future, keys: days("2030-03-01", "2030-03-02"), metrics: [ITEMS] }),
      "salesItemsByKey",
      ["2030-03-01", "2030-03-02"],
    );
    expect(futureDays["2030-03-01"]).toEqual({});
    const products = await byKey(
      dataBody({ group: "GROUP_TYPE_PRODUCT", keys: ids(PRODUCT_ID), metrics: [ITEMS] }),
      "salesItemsByKey",
      [PRODUCT_ID],
    );
    expect(products[PRODUCT_ID]).toEqual({});
    const empty = await rpc(request, token, `${SALE}/MetricSearch`, searchBody({ filters: future }));
    expectAccepted(empty, "a search over a month with no sales");
    const emptyIds = ((empty.body.keys ?? {}) as { ids?: { ids?: string[] } }).ids?.ids ?? [];
    expect(emptyIds, "no keys").toEqual([]);
    expect(Boolean(empty.body.hasNext), "no next page").toBe(false);

    // The stock service: served too (step 4). Every asked key comes back, all zero when nothing matched; the
    // search lists only keys with something on hand or on order (none for a product that does not exist, none for a
    // month in the future).
    const stockSearch = await rpc(request, token, `${STOCK}/MetricSearch`, searchBody({ group: "GROUP_TYPE_MONTHLY" }, READY, "expiring_value"));
    expectAccepted(stockSearch, "stock MetricSearch by MONTHLY on expiring_value", READY);
    expect(stockSearch.status).toBe(200);
    expect((stockSearch.body.keys ?? {}) as Record<string, unknown>, "MONTHLY keys are days").not.toHaveProperty("ids");
    const stockByKey = await rpc(request, token, `${STOCK}/MetricData`, dataBody({ group: "GROUP_TYPE_PRODUCT", keys: ids(PRODUCT_ID) }, [READY]));
    expectAccepted(stockByKey, "stock MetricData by PRODUCT", READY);
    const sd = (stockByKey.body.metricDatas as Array<Record<string, { items?: Record<string, unknown> }>>)[0];
    expect(Object.keys(sd), "the by-key case").toEqual(["readyStockByKey"]);
    expect(Object.keys(sd.readyStockByKey.items ?? {}), "the asked product comes back").toEqual([PRODUCT_ID]);
    expect(sd.readyStockByKey.items?.[PRODUCT_ID], "a product that does not exist: all zero").toEqual({});
    const stockHead = await rpc(request, token, `${STOCK}/MetricData`, dataBody({}, [READY]));
    expectAccepted(stockHead, "stock MetricData SUMMARY", READY);
    expect(Object.keys((stockHead.body.metricDatas as Array<Record<string, unknown>>)[0])).toEqual(["readyStockSummary"]);
    expect(Math.abs(Date.now() / 1000 - Number(stockHead.body.asOfUnix)), "stock as_of is about now").toBeLessThan(60);
    const stockFuture = await rpc(request, token, `${STOCK}/MetricSearch`, searchBody({ group: "GROUP_TYPE_DAILY", filters: future }, READY, "units"));
    expectAccepted(stockFuture, "stock search over a month in the future", READY);
    expect(((stockFuture.body.keys ?? {}) as { days?: { days?: string[] } }).days?.days ?? [], "no future day").toEqual([]);
    const stockFutureDays = await rpc(
      request,
      token,
      `${STOCK}/MetricData`,
      dataBody({ group: "GROUP_TYPE_DAILY", filters: future, keys: days("2030-03-01", "2030-03-02") }, [READY]),
    );
    expectAccepted(stockFutureDays, "stock DAILY in the future", READY);
    const fd = (stockFutureDays.body.metricDatas as Array<Record<string, { items?: Record<string, unknown> }>>)[0];
    expect(fd.readyStockByKey.items, "future days: present, all zero").toEqual({ "2030-03-01": {}, "2030-03-02": {} });
  });

  test("8. policy: OWNER and PHARMACIST (Admin) get through; CASHIER and APOTEKER are PermissionDenied; none is public", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const marker = Date.now();
    const password = "Test1234!";

    const createUser = async (role: string): Promise<string> => {
      const email = `metric-${role.replace("ROLE_", "").toLowerCase()}-${marker}@e2e.local`;
      const r = await rpc(request, owner, "user_iface.v1.UserService/CreateUser", {
        email,
        name: `Metric ${role} ${marker}`,
        password,
        role,
      });
      expect(r.code, `create ${role}: ${r.message}`).toBe("ok");
      return email;
    };

    const adminEmail = await createUser("ROLE_PHARMACIST");
    const cashierEmail = await createUser("ROLE_CASHIER");

    // APOTEKER can only be assigned in pharmacy mode. Switch, create, and put the shop's mode back.
    const before = await rpc(request, owner, "settings_iface.v1.SettingsService/GetSettings", {});
    expect(before.code, before.message).toBe("ok");
    const s = (before.body.settings ?? {}) as Record<string, unknown>;
    const keep = {
      lowStockThreshold: s.lowStockThreshold ?? 0,
      appTitle: s.appTitle ?? "",
      refundWindowDays: s.refundWindowDays ?? 0,
    };
    const originalMode = String(s.businessType ?? "BUSSINESS_TYPE_UNSPECIFIED");
    let apotekerEmail = "";
    try {
      const sw = await rpc(request, owner, "settings_iface.v1.SettingsService/UpdateSettings", {
        ...keep,
        businessType: "BUSSINESS_TYPE_PHARMACY_SHOP",
      });
      expect(sw.code, sw.message).toBe("ok");
      apotekerEmail = await createUser("ROLE_APOTEKER");
    } finally {
      const back = await rpc(request, owner, "settings_iface.v1.SettingsService/UpdateSettings", {
        ...keep,
        // UNSPECIFIED would mean "leave unchanged"; a never-configured shop behaves as retail.
        businessType: originalMode === "BUSSINESS_TYPE_PHARMACY_SHOP" ? originalMode : "BUSSINESS_TYPE_RETAIL",
      });
      expect(back.code, back.message).toBe("ok");
    }

    const tokens: Record<string, string | null> = {
      OWNER: owner,
      PHARMACIST: await login(request, adminEmail, password),
      CASHIER: await login(request, cashierEmail, password),
      APOTEKER: await login(request, apotekerEmail, password),
      anonymous: null,
    };
    const expected: Record<string, string> = {
      OWNER: "accepted",
      PHARMACIST: "accepted",
      CASHIER: "permission_denied",
      APOTEKER: "permission_denied",
      anonymous: "unauthenticated",
    };

    const procs: Array<[string, unknown]> = [
      [`${SALE}/MetricSearch`, searchBody()],
      [`${SALE}/MetricData`, dataBody({ metrics: [SALES, ITEMS] })],
      [`${STOCK}/MetricSearch`, searchBody({ group: "GROUP_TYPE_PRODUCT" }, READY, "units")],
      [`${STOCK}/MetricData`, dataBody({}, [READY])],
    ];
    for (const [proc, body] of procs) {
      for (const [who, token] of Object.entries(tokens)) {
        const r = await rpc(request, token, proc, body);
        // "accepted": served (ok) by either service.
        const want = expected[who] === "accepted" ? acceptedCode(proc) : expected[who];
        expect(r.code, `${who} → ${proc}: ${r.message}`).toBe(want);
      }
      // The gate runs before validation: a malformed request from the till is still PermissionDenied, so the
      // till learns nothing about the contract.
      for (const who of ["CASHIER", "APOTEKER"]) {
        const r = await rpc(request, tokens[who], proc, { groupBy: "GROUP_TYPE_UNSPECIFIED" });
        expect(r.code, `${who} → ${proc} (malformed): ${r.message}`).toBe("permission_denied");
      }
      const anon = await rpc(request, null, proc, { groupBy: "GROUP_TYPE_UNSPECIFIED" });
      expect(anon.code, `anonymous → ${proc} (malformed)`).toBe("unauthenticated");
    }

    // Admin passes the gate but is validated like the owner.
    expectInvalid(
      await rpc(request, tokens.PHARMACIST, `${SALE}/MetricSearch`, searchBody({ group: "GROUP_TYPE_SUMMARY" })),
      "Admin's malformed search",
    );

    // The shop's mode is back where it was.
    const after = await rpc(request, owner, "settings_iface.v1.SettingsService/GetSettings", {});
    const mode = String(((after.body.settings ?? {}) as Record<string, unknown>).businessType ?? "BUSSINESS_TYPE_UNSPECIFIED");
    expect(mode === "BUSSINESS_TYPE_PHARMACY_SHOP").toBe(originalMode === "BUSSINESS_TYPE_PHARMACY_SHOP");
  });

  test("9. the binary's BucketKey puts 2024-02-29, Sun 2026-12-06, 2026-12-31 and 2027-01-01 in the calendar's week/month/year", async ({
    request,
  }) => {
    // BucketKey is what MetricData checks a time key against: a key that is not its period's first day is refused
    // naming the first day ("(<key> is)"), so the real binary tells us BucketKey's answer. The SAME truth table is
    // checked against metric.BucketExpr's SQL on Postgres (5 session zones) and SQLite outside this spec
    // (justmart_e2e_data/logs/t_ae5d9521/t_ae5d9521_bucketexpr_{pg.sql,sqlite.py}), which is what makes the SQL and
    // the keys agree.
    const token = await ownerToken(request);
    const truth: Record<string, Record<string, string>> = {
      "2024-02-29": { GROUP_TYPE_WEEKLY: "2024-02-26", GROUP_TYPE_MONTHLY: "2024-02-01", GROUP_TYPE_YEARLY: "2024-01-01" },
      "2026-12-06": { GROUP_TYPE_WEEKLY: "2026-11-30", GROUP_TYPE_MONTHLY: "2026-12-01", GROUP_TYPE_YEARLY: "2026-01-01" },
      "2026-12-31": { GROUP_TYPE_WEEKLY: "2026-12-28", GROUP_TYPE_MONTHLY: "2026-12-01", GROUP_TYPE_YEARLY: "2026-01-01" },
      "2027-01-01": { GROUP_TYPE_WEEKLY: "2026-12-28", GROUP_TYPE_MONTHLY: "2027-01-01", GROUP_TYPE_YEARLY: "2027-01-01" },
      "2025-01-01": { GROUP_TYPE_WEEKLY: "2024-12-30", GROUP_TYPE_MONTHLY: "2025-01-01", GROUP_TYPE_YEARLY: "2025-01-01" },
    };
    for (const [day, byGroup] of Object.entries(truth)) {
      for (const [group, first] of Object.entries(byGroup)) {
        const r = await rpc(
          request,
          token,
          `${SALE}/MetricData`,
          dataBody({ group, filters: [range("2024-01-01", "2024-12-31")], keys: days(day) }),
        );
        if (first === day) {
          expectAccepted(r, `${group} key ${day} is its own period's first day`);
        } else {
          expectInvalid(r, `${group} key ${day}`);
          expect(r.message, `${group} of ${day}`).toContain(`(${first} is)`);
        }
        // And the first day itself is always a valid key.
        expectAccepted(
          await rpc(request, token, `${SALE}/MetricData`, dataBody({ group, keys: days(first) })),
          `${group} key ${first}`,
        );
      }
    }
  });
});
