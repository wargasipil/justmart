import fs from "node:fs";
import path from "node:path";

import type { BrowserContext, Page, TestInfo } from "@playwright/test";

import {
  addDays,
  call,
  createCashier,
  createCustomer,
  createWarehouse,
  dayKey,
  ITEMS,
  marker,
  mondayOf,
  ownerToken,
  parseDay,
  type ProductRec,
  SALES,
  type SaleRec,
  sell,
  today,
} from "./_saleReport";
import { addLot, createProduct, READY } from "./_stockReport";
import { expect, test } from "./_helpers";

// Analytics revamp, the frontend DATA LAYER (frontend/src/lib/analytics: catalogue, period, provider, url, state,
// remembered) driven for real: the browser imports the snapshot's own modules from a Vite dev server whose /api proxy
// points at the tester's binary, so every call goes through the app's real transport (owner token + X-Warehouse-Id
// from localStorage) to the real SaleAnalyticService / StockAnalyticService. There is no analytics screen yet.
//
// A live server books every sale "now", so the history is made in three steps (t_2be95e14 ran them on SQLite):
//
//   1. seed     JUSTMART_DL_PHASE=seed, server running on a fresh database: one warehouse, four products (three sold,
//               one only stocked), two cashiers, a customer, five sales; writes the manifest (JUSTMART_DL_MANIFEST)
//               naming the local time each lot's arrival and each sale is to be dated at.
//   2. date     server stopped, every outbox row done: python analytics-data-layer.backdate.py <manifest> <justmart.db>
//               moves the lots' PURCHASE movements and the sales (with their SALE movements), and drops the 'sale'
//               and 'stock' rows of analytic_report_builds so the next boot rebuilds both report tables.
//   3. verify   JUSTMART_DL_PHASE=verify on the same database (rebooted), plus a Vite dev server of this checkout on
//               JUSTMART_DL_VITE (default http://127.0.0.1:5198) proxying /api to the binary:
//                 npx vite --config vite.tester.config.ts --port 5198 --strictPort --host 127.0.0.1
//
// The history, relative to the seed day S (range R = S-6 .. S-1; S-6, S-4, S-2 are quiet):
//   S-6 08:0x  lots arrive: P1 10 @3000, P2 8 @2500, P3 3 @2000, P4 7 @1000
//   S-5 10:00  s1 cashier C1, customer K: P1 x2, P2 x1
//   S-3 11:00  s2 cashier C2: P1 x1, P3 x3 (P3 sold out)
//   S-1 09:30  s3 cashier C1: P2 x2
//   S-1 15:00  s4 cashier C2: P1 x1
//   S   (now)  s5 cashier C1: P1 x1; a second lot of P4 (5 @1000)   <- outside R: R's figures must not move
//
// Without the phase variable the whole file is skipped.

const PHASE = process.env.JUSTMART_DL_PHASE ?? "";
const MANIFEST = process.env.JUSTMART_DL_MANIFEST ?? "";
const VITE = process.env.JUSTMART_DL_VITE ?? "http://127.0.0.1:5198";

const SALE_SVC = "pos_iface.v1.SaleAnalyticService";
const STOCK_SVC = "inventory_iface.v1.StockAnalyticService";

const SALES_F = ["revenue", "cogs", "profit", "sales_count", "service_fee", "discount"];
const ITEMS_F = ["item_revenue", "cogs", "gross_profit", "qty_sold"];
const READY_F = ["units", "value", "ongoing", "expiring_units", "expiring_value"];

type Body = Record<string, number>;
type Seeded = { key: string; day: string; cashier: "C1" | "C2"; sale: SaleRec };
type LotRec = { key: string; productKey: string; batchId: string; cost: number; qty: number; day: string };
type Manifest = {
  seededOn: string;
  marker: string;
  warehouseId: string;
  products: Record<string, ProductRec>;
  lots: LotRec[];
  cashiers: Record<"C1" | "C2", { id: string; name: string; email: string }>;
  customer: { id: string; name: string };
  sales: Seeded[];
  movements: Array<{ batchId: string; type: string; at: string }>;
  saleDates: Array<{ saleId: string; at: string }>;
};

// ---- the data layer's request / answer shapes (provider.ts) -------------------------------------------------------

type Sort = { by: "key"; dir: "asc" | "desc" } | { by: "field"; metricId: string; field: string; dir: "asc" | "desc" };
type Filters = { from: string; to: string; product?: string; user?: string; customer?: string; accounts?: string[] };
type RowsReq = { groupBy: string; metricIds: string[]; filters: Filters; sort: Sort; page: number; pageSize: number };
type Rows = {
  groupBy: string;
  keys: string[];
  hasNext: boolean;
  cells: Record<string, Record<string, Body>>;
  asOfUnix?: number;
};
type Report = Rows & { summary: Record<string, Body> };
type Heard = Array<{ g: string; k: string[] }>;

// ---- the oracle -----------------------------------------------------------------------------------------------------

function zeroOf(fields: string[]): Body {
  return Object.fromEntries(fields.map((f) => [f, 0]));
}

function salesBody(sales: Seeded[]): Body {
  const out = zeroOf(SALES_F);
  for (const { sale } of sales) {
    out.revenue += sale.total;
    out.cogs += sale.cogs;
    out.profit += sale.total - sale.cogs;
    out.sales_count += 1;
    out.service_fee += sale.fee;
    out.discount += sale.discount;
  }
  return out;
}

function itemsBody(sales: Seeded[], productId?: string): Body {
  const out = zeroOf(ITEMS_F);
  for (const { sale } of sales) {
    for (const l of sale.lines) {
      if (productId !== undefined && l.productId !== productId) continue;
      out.item_revenue += l.lineTotal;
      out.cogs += l.cogs;
      out.gross_profit += l.lineTotal - l.cogs;
      out.qty_sold += l.qty;
    }
  }
  return out;
}

/** Ready stock at the close of `day` (all products, or one): lots arrived minus units sold, both up to that day. */
function readyAt(M: Manifest, day: string, productId?: string): Body {
  const out = zeroOf(READY_F);
  for (const lot of M.lots) {
    const p = M.products[lot.productKey];
    if (productId !== undefined && p.id !== productId) continue;
    if (lot.day > day) continue;
    out.units += lot.qty;
    out.value += lot.qty * lot.cost;
  }
  for (const s of M.sales) {
    if (s.day > day) continue;
    for (const l of s.sale.lines) {
      if (productId !== undefined && l.productId !== productId) continue;
      const lot = M.lots.find((x) => M.products[x.productKey].id === l.productId)!;
      out.units -= l.qty;
      out.value -= l.qty * lot.cost;
    }
  }
  return out;
}

function sumBodies(bodies: Body[], fields: string[]): Body {
  const out = zeroOf(fields);
  for (const b of bodies) for (const f of fields) out[f] += b[f] ?? 0;
  return out;
}

const show = (v: unknown) => JSON.stringify(v);

/** A search request's page (proto3 JSON leaves a 0 offset out). */
function pageOf(r: { body?: Record<string, unknown> }) {
  const pg = (r.body?.page ?? {}) as { offset?: number; limit?: number };
  return { offset: Number(pg.offset ?? 0), limit: Number(pg.limit ?? 0) };
}

// ---- the browser side: a Vite page of this checkout -------------------------------------------------------------------

type Net = {
  seq: number;
  kind: "req" | "res";
  svc: string;
  method: string;
  body?: Record<string, unknown>;
  wh?: string;
  status?: number;
};

function recorder(page: Page) {
  const log: Net[] = [];
  const pending: Promise<unknown>[] = [];
  let seq = 0;
  // Requests logged since the last clear(): a response counts only when its request does (the app behind the
  // harness may have a call in flight across a clear()).
  let current = new WeakSet<object>();
  const parse = (url: string) => {
    const m = /\/api\/([\w.]+)\/(\w+)(?:\?|$)/.exec(url);
    return m ? { svc: m[1], method: m[2] } : null;
  };
  page.on("request", (r) => {
    const p = parse(r.url());
    if (!p) return;
    let body: Record<string, unknown> | undefined;
    try {
      body = r.postDataJSON() as Record<string, unknown>;
    } catch {
      body = undefined;
    }
    current.add(r);
    log.push({ seq: seq++, kind: "req", ...p, body, wh: r.headers()["x-warehouse-id"] });
  });
  page.on("response", (r) => {
    const p = parse(r.url());
    if (!p || !current.has(r.request())) return;
    const ev: Net = { seq: seq++, kind: "res", ...p, status: r.status() };
    log.push(ev);
    pending.push(
      r
        .json()
        .then((j) => (ev.body = j as Record<string, unknown>))
        .catch(() => undefined),
    );
  });
  return {
    log,
    clear() {
      log.length = 0;
      current = new WeakSet<object>();
    },
    /** Every data-layer request (analytics + name resolves) answered and every answer's body read. */
    async settle() {
      const ours = (e: Net) => e.svc === SALE_SVC || e.svc === STOCK_SVC || e.method.startsWith("Resolve");
      await expect
        .poll(() => log.filter((e) => ours(e) && e.kind === "res").length - log.filter((e) => ours(e) && e.kind === "req").length, {
          message: "every request has its response",
          timeout: 10_000,
        })
        .toBe(0);
      await Promise.all(pending.splice(0));
    },
    analytic(kind: "req" | "res", method?: string) {
      return log.filter(
        (e) => e.kind === kind && (e.svc === SALE_SVC || e.svc === STOCK_SVC) && (!method || e.method === method),
      );
    },
  };
}
type Recorder = ReturnType<typeof recorder>;

type W = { __dl: Record<string, Record<string, (...a: unknown[]) => unknown>> };

// SENSITIVITY (t_2be95e14): JUSTMART_DL_MUTANT=<name> rewrites one line of a module as Vite serves it to this page (no
// file is touched), so a run shows which tests catch that regression. Each must make the tests named beside it fail.
const MUTANTS: Record<string, { path: string; from: string; to: string; breaks: string }> = {
  "spine-oldest-first": {
    path: "/src/lib/analytics/provider.ts",
    from: `if (req.sort.dir === "desc") spine.reverse();`,
    to: ";",
    breaks: "scenario 3, scenario 7",
  },
  "page-offset": {
    path: "/src/lib/analytics/provider.ts",
    from: "const offset = req.page * req.pageSize;",
    to: "const offset = req.page;",
    breaks: "scenario 1, scenario 7",
  },
  "newest-as-of": {
    path: "/src/lib/analytics/provider.ts",
    from: "b < a ? b : a",
    to: "b > a ? b : a",
    breaks: "scenario 6",
  },
  "zeros-for-missing": {
    path: "/src/lib/analytics/provider.ts",
    from: "items[key] ?? {}",
    to: "items[key] ?? Object.fromEntries(def.fields.map((f) => [f.name, 0]))",
    breaks: "provider contract",
  },
  "headline-after-search": {
    path: "/src/lib/analytics/provider.ts",
    from: "const headline = loadHeadline(req, clients);",
    to: "const headline = new Promise((r) => setTimeout(r, 400)).then(() => loadHeadline(req, clients));",
    breaks: "scenario 1",
  },
  "sunday-weeks": {
    path: "/src/lib/analytics/period.ts",
    from: "(d.getUTCDay() + 6) % 7",
    to: "d.getUTCDay()",
    breaks: "scenario 4",
  },
  "prefetch-other-key": {
    path: "/src/queries/refs.ts",
    from: `product: ["productRefs"`,
    to: `product: ["productRef"`,
    breaks: "prefetchRefs",
  },
};

let M: Manifest;
let ctx: BrowserContext;
let vp: Page;
let net: Recorder;
const consoleErrors: string[] = [];

function storageItems(testInfo: TestInfo): Record<string, string> {
  const state = testInfo.project.use.storageState;
  const out: Record<string, string> = {};
  if (typeof state !== "string") return out;
  const file = path.resolve(path.dirname(testInfo.config.configFile ?? "."), state);
  const json = JSON.parse(fs.readFileSync(file, "utf8")) as {
    origins?: Array<{ localStorage?: Array<{ name: string; value: string }> }>;
  };
  for (const o of json.origins ?? []) for (const i of o.localStorage ?? []) out[i.name] = i.value;
  return out;
}

async function installHarness(page: Page): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return (await page.evaluate(`(async () => {
        const [provider, period, state, url, remembered, catalogue, refs, qc] = await Promise.all([
          import("/src/lib/analytics/provider.ts"),
          import("/src/lib/analytics/period.ts"),
          import("/src/lib/analytics/state.ts"),
          import("/src/lib/analytics/url.ts"),
          import("/src/lib/analytics/remembered.ts"),
          import("/src/lib/analytics/catalogue.ts"),
          import("/src/queries/refs.ts"),
          import("/src/lib/queryClient.ts"),
        ]);
        window.__dl = { provider, period, state, url, remembered, catalogue, refs, qc };
        return Object.keys(provider).sort().join(",");
      })()`)) as string;
    } catch (e) {
      // Vite may reload the page once after optimizing a dependency it had not seen.
      if (attempt >= 2) throw e;
      await page.waitForLoadState("networkidle");
    }
  }
}

/** loadReport in the page; also what onKeys heard. */
async function loadReport(req: RowsReq): Promise<{ res: Report; heard: Heard }> {
  return vp.evaluate(async (r) => {
    const heard: Array<{ g: string; k: string[] }> = [];
    const dl = (window as unknown as W).__dl;
    const res = await dl.provider.loadReport(r, (g: unknown, k: unknown) => heard.push({ g: g as string, k: [...(k as string[])] }));
    return { res: res as never, heard };
  }, req);
}

async function loadRows(req: RowsReq): Promise<{ res: Rows; heard: Heard }> {
  return vp.evaluate(async (r) => {
    const heard: Array<{ g: string; k: string[] }> = [];
    const dl = (window as unknown as W).__dl;
    const res = await dl.provider.loadRows(r, (g: unknown, k: unknown) => heard.push({ g: g as string, k: [...(k as string[])] }));
    return { res: res as never, heard };
  }, req);
}

async function loadHeadline(scope: { groupBy: string; metricIds: string[]; filters: Filters }) {
  return vp.evaluate(
    (s) => (window as unknown as W).__dl.provider.loadHeadline(s) as Promise<{ summary: Record<string, Body>; asOfUnix?: number }>,
    scope,
  );
}

/** A call that must fail: its error message. */
async function failureOf(fn: "loadRows" | "loadHeadline" | "loadReport", arg: unknown): Promise<string> {
  return vp.evaluate(
    async ({ fn, arg }) => {
      try {
        await (window as unknown as W).__dl.provider[fn](arg);
        return "(resolved)";
      } catch (e) {
        return String((e as Error).message ?? e);
      }
    },
    { fn, arg },
  );
}

const D = (n: number) => dayKey(addDays(parseDay(M.seededOn), n));
const RANGE = () => ({ from: D(-6), to: D(-1) });
const inRange = (s: Seeded) => s.day >= D(-6) && s.day <= D(-1);
const pid = (k: string) => M.products[k].id;

function itemsSort(dir: "asc" | "desc" = "desc"): Sort {
  return { by: "field", metricId: ITEMS, field: "item_revenue", dir };
}
function unitsSort(dir: "asc" | "desc" = "desc"): Sort {
  return { by: "field", metricId: READY, field: "units", dir };
}

function expectBody(actual: Body | undefined, expected: Body, what: string) {
  expect(actual, `${what}: ${show(actual)} vs ${show(expected)}`).toEqual(expected);
}

/** Every analytic request of the last call carried the test's warehouse and the range. */
function expectScoped(what: string, range = RANGE()) {
  for (const r of net.analytic("req")) {
    expect(r.wh, `${what}: ${r.svc}/${r.method} carries X-Warehouse-Id`).toBe(M.warehouseId);
    const filters = (r.body?.filters ?? []) as Array<Record<string, unknown>>;
    expect(filters, `${what}: ${r.svc}/${r.method} sends the date range`).toContainEqual({
      dateRangeFilter: { dateMin: range.from, dateMax: range.to },
    });
  }
}

// =====================================================================================================================

test.describe("analytics data layer — seed", () => {
  test.skip(PHASE !== "seed" || !MANIFEST, "needs JUSTMART_DL_PHASE=seed and JUSTMART_DL_MANIFEST");

  test("seed: three products sold by two cashiers over the week, one product only stocked", async ({ request }) => {
    test.setTimeout(120_000);
    const owner = await ownerToken(request);
    const m = marker();
    const S = today();
    const d = (n: number) => dayKey(addDays(S, n));
    const at = (n: number, hm: string) => `${d(n)} ${hm}:00`;

    const W = await createWarehouse(request, owner, `DL${m}`, `DL ${m} Gudang`);
    const defs: Array<[string, string, number, number, number]> = [
      ["P1", "Alpha", 5_000, 3_000, 10],
      ["P2", "Bravo", 4_000, 2_500, 8],
      ["P3", "Charlie", 3_000, 2_000, 3],
      ["P4", "Delta", 2_000, 1_000, 7],
    ];
    const products: Record<string, ProductRec> = {};
    const lots: LotRec[] = [];
    const movements: Manifest["movements"] = [];
    for (const [i, [k, label, price, cost, qty]] of defs.entries()) {
      const sku = `DL-${m}-${k}`;
      const name = `DL ${m} ${label}`;
      const p = await createProduct(request, owner, sku, name, price);
      products[k] = { id: p.id, sku, name, price, cost };
      const batchId = await addLot(request, owner, W, p.id, `${sku}-L1`, cost, qty);
      lots.push({ key: `${k}-L1`, productKey: k, batchId, cost, qty, day: d(-6) });
      movements.push({ batchId, type: "PURCHASE", at: at(-6, `08:0${i}`) });
    }

    const c1 = await createCashier(request, owner, `${m}A`, [W]);
    const c2 = await createCashier(request, owner, `${m}B`, [W]);
    const customerName = `DL ${m} Pelanggan`;
    const customerId = await createCustomer(request, owner, customerName);

    const P = products;
    const sales: Seeded[] = [];
    const saleDates: Manifest["saleDates"] = [];
    const sold = async (key: string, cashier: "C1" | "C2", n: number | null, hm: string, lines: Array<[string, number]>, opts = {}) => {
      const token = cashier === "C1" ? c1.token : c2.token;
      const sale = await sell(request, token, W, lines.map(([k, qty]) => ({ product: P[k], qty })), opts);
      sales.push({ key, cashier, day: n === null ? d(0) : d(n), sale });
      if (n !== null) saleDates.push({ saleId: sale.id, at: at(n, hm) });
    };
    // In the order the history reads (one lot per product, so FEFO has no choice to make).
    await sold("s1", "C1", -5, "10:00", [["P1", 2], ["P2", 1]], { customerId });
    await sold("s2", "C2", -3, "11:00", [["P1", 1], ["P3", 3]]);
    await sold("s3", "C1", -1, "09:30", [["P2", 2]]);
    await sold("s4", "C2", -1, "15:00", [["P1", 1]]);
    await sold("s5", "C1", null, "", [["P1", 1]]);
    const lot2 = await addLot(request, owner, W, P.P4.id, `DL-${m}-P4-L2`, 1_000, 5);
    lots.push({ key: "P4-L2", productKey: "P4", batchId: lot2, cost: 1_000, qty: 5, day: d(0) });

    const manifest: Manifest = {
      seededOn: d(0),
      marker: m,
      warehouseId: W,
      products,
      lots,
      cashiers: {
        C1: { id: c1.id, name: `SR Cashier ${m}A`, email: c1.email },
        C2: { id: c2.id, name: `SR Cashier ${m}B`, email: c2.email },
      },
      customer: { id: customerId, name: customerName },
      sales,
      movements,
      saleDates,
    };
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
    expect(sales.map((s) => s.sale.cashierId)).toEqual([c1.id, c2.id, c1.id, c2.id, c1.id]);
  });
});

// =====================================================================================================================

test.describe("analytics data layer — the real modules against the live services", () => {
  test.skip(PHASE !== "verify" || !MANIFEST, "needs JUSTMART_DL_PHASE=verify and JUSTMART_DL_MANIFEST");
  test.describe.configure({ timeout: 120_000 });

  test.beforeAll(async ({ browser }, testInfo) => {
    M = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Manifest;
    const items = storageItems(testInfo);
    expect(items.justmart_access_token, "global.setup stored the owner's token").toBeTruthy();
    // Only the ACCESS token is copied: a refresh here would rotate the family global.setup's file still holds.
    ctx = await browser.newContext({
      baseURL: VITE,
      // JUSTMART_DL_TZ runs the browser in another zone than the server's: the data layer's days must not move.
      ...(process.env.JUSTMART_DL_TZ ? { timezoneId: process.env.JUSTMART_DL_TZ } : {}),
      storageState: {
        cookies: [],
        origins: [
          {
            origin: VITE,
            localStorage: [
              { name: "justmart_access_token", value: items.justmart_access_token },
              { name: "justmart_warehouse_id", value: M.warehouseId },
              { name: "justmart_lang", value: "en" },
            ],
          },
        ],
      },
    });
    vp = await ctx.newPage();
    const mutant = process.env.JUSTMART_DL_MUTANT;
    if (mutant) {
      const mu = MUTANTS[mutant];
      expect(mu, `known mutant (${Object.keys(MUTANTS).join(", ")})`).toBeDefined();
      await ctx.route(
        (url) => url.pathname === mu.path,
        async (route) => {
          const response = await route.fetch();
          const code = await response.text();
          if (!code.includes(mu.from)) throw new Error(`mutant ${mutant}: ${mu.path} no longer holds ${mu.from}`);
          await route.fulfill({ response, body: code.replace(mu.from, mu.to) });
        },
      );
    }
    vp.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    vp.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));
    net = recorder(vp);
    await vp.goto("/");
    await vp.waitForLoadState("networkidle");
    const exported = await installHarness(vp);
    expect(exported, "the provider's exports").toContain("loadReport");
    if (process.env.JUSTMART_DL_TZ) {
      expect(await vp.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), "the browser's zone").toBe(
        process.env.JUSTMART_DL_TZ,
      );
    }
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test.beforeEach(() => {
    net.clear();
    consoleErrors.length = 0;
  });

  test.afterEach(() => {
    expect(consoleErrors, "no console error on the Vite page").toEqual([]);
  });

  test("scenario 1: product group, Product sales + Ready stock, ranked by item revenue, 2 a page: every sold product once, the pages add up to the headline, every key has a stock body", async () => {
    const req = (page: number): RowsReq => ({
      groupBy: "product",
      metricIds: [ITEMS, READY],
      filters: RANGE(),
      sort: itemsSort(),
      page,
      pageSize: 2,
    });

    const pages: Report[] = [];
    for (let p = 0; ; p++) {
      net.clear();
      const { res, heard } = await loadReport(req(p));
      await net.settle();
      pages.push(res);

      // The wire: ONE search, on the sale service (it owns item_revenue); a fill per service with exactly the page's keys.
      const searches = net.analytic("req", "MetricSearch");
      expect(searches.map((s) => s.svc), `page ${p}: one search, on the sale service`).toEqual([SALE_SVC]);
      expect(searches[0].body, `page ${p}: the search asks`).toMatchObject({
        groupBy: "GROUP_TYPE_PRODUCT",
        sort: { metricId: ITEMS, field: "item_revenue", sortType: "SORT_TYPE_DESC" },
      });
      expect(pageOf(searches[0]), `page ${p}: offset + limit`).toEqual({ offset: p * 2, limit: 2 });
      const datas = net.analytic("req", "MetricData");
      const fills = datas.filter((r) => r.body?.groupBy === "GROUP_TYPE_PRODUCT");
      const heads = datas.filter((r) => r.body?.groupBy === "GROUP_TYPE_SUMMARY");
      expect(fills.map((r) => r.svc).sort(), `page ${p}: one fill per service`).toEqual([STOCK_SVC, SALE_SVC].sort());
      for (const f of fills) {
        expect(f.body?.keys, `page ${p}: ${f.svc} fills exactly the page's keys`).toEqual({ ids: { ids: res.keys } });
        expect(f.body?.metricIds).toEqual([f.svc === SALE_SVC ? ITEMS : READY]);
      }
      expect(heads.map((r) => r.svc).sort(), `page ${p}: one headline call per service`).toEqual([STOCK_SVC, SALE_SVC].sort());
      // The headline is asked before the search answers (it needs no keys).
      const searchAnswered = net.log.find((e) => e.kind === "res" && e.method === "MetricSearch")!.seq;
      for (const h of heads) expect(h.seq, `page ${p}: the ${h.svc} headline is asked before the search answers`).toBeLessThan(searchAnswered);
      // And every fill after it (step 2 needs step 1's keys).
      for (const f of fills) expect(f.seq, `page ${p}: the ${f.svc} fill follows the search's answer`).toBeGreaterThan(searchAnswered);
      expectScoped(`page ${p}`);

      // onKeys heard the page's keys, once, under the product group.
      expect(heard, `page ${p}: onKeys`).toEqual([{ g: "product", k: res.keys }]);
      expect(res.groupBy).toBe("product");

      // Every key has a body for both metrics; Ready stock's is a real body (0 units for a sold-out product, not {}).
      for (const k of res.keys) {
        expect(Object.keys(res.cells[ITEMS][k] ?? {}).sort(), `items body of ${k}`).toEqual([...ITEMS_F].sort());
        expect(Object.keys(res.cells[READY][k] ?? {}).sort(), `ready body of ${k}`).toEqual([...READY_F].sort());
      }
      if (!res.hasNext) break;
      expect(res.keys.length, `page ${p} announces a next page, so it is full`).toBe(2);
      expect(p, "paging ends").toBeLessThan(10);
    }

    const keys = pages.flatMap((p) => p.keys);
    expect(new Set(keys).size, `keys never repeat across pages: ${show(keys)}`).toBe(keys.length);
    // Every product with sales appears, ranked by its revenue in the range: P1 20 000, P2 12 000, P3 9 000. The
    // product that was only stocked has no sale fact and is not a row of a ranking by item revenue.
    expect(keys, "the sold products, by item revenue, largest first").toEqual([pid("P1"), pid("P2"), pid("P3")]);
    expect(pages.map((p) => p.keys.length)).toEqual([2, 1]);
    expect(pages.map((p) => p.hasNext)).toEqual([true, false]);

    const sales = M.sales.filter(inRange);
    for (const k of ["P1", "P2", "P3"]) {
      const page = pages.find((p) => p.keys.includes(pid(k)))!;
      expectBody(page.cells[ITEMS][pid(k)], itemsBody(sales, pid(k)), `${k} item figures over the range`);
      expectBody(page.cells[READY][pid(k)], readyAt(M, D(-1), pid(k)), `${k} ready stock at the range's end`);
    }
    expect(pages.find((p) => p.keys.includes(pid("P3")))!.cells[READY][pid("P3")].units, "sold-out P3: 0 units, present").toBe(0);

    // The pages add up to the headline, and the headline is the seed's.
    const all = pages.flatMap((p) => p.keys.map((k) => p.cells[ITEMS][k]));
    const summed = sumBodies(all, ITEMS_F);
    for (const p of pages) expectBody(p.summary[ITEMS], summed, "Σ every page's item figures = the headline");
    expectBody(summed, itemsBody(sales), "the headline = the seed's item figures over the range");
    // Ready stock's headline is the range end's position, the same on every page.
    for (const p of pages) expectBody(p.summary[READY], readyAt(M, D(-1)), "Ready stock headline = the range end's position");
  });

  test("scenario 2: ranked by Ready stock units — the search goes to the stock service only; the product with stock and no sales is a row with item figures 0", async () => {
    const base = { groupBy: "product", metricIds: [ITEMS, READY], filters: RANGE(), sort: unitsSort() };
    const { res } = await loadReport({ ...base, page: 0, pageSize: 25 });
    await net.settle();

    const searches = net.analytic("req", "MetricSearch");
    expect(searches.map((s) => s.svc), "one search, on the stock service; none on the sale service").toEqual([STOCK_SVC]);
    expect(searches[0].body).toMatchObject({
      groupBy: "GROUP_TYPE_PRODUCT",
      sort: { metricId: READY, field: "units", sortType: "SORT_TYPE_DESC" },
    });
    expect(pageOf(searches[0])).toEqual({ offset: 0, limit: 25 });
    expectScoped("units sort");

    // At the range's end: P4 7, P1 6, P2 5 (P3 sold out).
    expect(res.keys.slice(0, 3), `ranked by units, largest first: ${show(res.keys)}`).toEqual([pid("P4"), pid("P1"), pid("P2")]);
    expect(res.keys.every((k) => Object.values(M.products).some((p) => p.id === k)), "only the warehouse's products").toBe(true);
    const units = res.keys.map((k) => res.cells[READY][k].units);
    expect(units, "units never increase down the ranking").toEqual([...units].sort((a, b) => b - a));

    // The stocked-only product is a row, its item figures 0 — present zeros (the sale service answered the key).
    expectBody(res.cells[ITEMS][pid("P4")], zeroOf(ITEMS_F), "P4 (stock, no sales) item figures");
    expectBody(res.cells[READY][pid("P4")], readyAt(M, D(-1), pid("P4")), "P4 ready stock at the range's end");

    // Paged 2 at a time, the same ranking, keys never repeating.
    const walked: string[] = [];
    for (let p = 0; ; p++) {
      net.clear();
      const { res: page } = await loadRows({ ...base, page: p, pageSize: 2 });
      await net.settle();
      expect(net.analytic("req", "MetricSearch").map((s) => s.svc), `page ${p}`).toEqual([STOCK_SVC]);
      walked.push(...page.keys);
      if (!page.hasNext) break;
      expect(p).toBeLessThan(10);
    }
    expect(walked, "2 a page walks the same ranking").toEqual(res.keys);
  });

  test("scenario 3: daily group sorted by period — no search at all; every day of the range newest first, quiet days zero; rows add up to the headline; a position's headline is the newest day's", async () => {
    const req: RowsReq = { groupBy: "daily", metricIds: [SALES], filters: RANGE(), sort: { by: "key", dir: "desc" }, page: 0, pageSize: 25 };
    const { res, heard } = await loadReport(req);
    await net.settle();

    expect(net.analytic("req", "MetricSearch"), "the browser lists the periods: no MetricSearch on any service").toEqual([]);
    const spine = [D(-1), D(-2), D(-3), D(-4), D(-5), D(-6)];
    expect(res.keys, "every day of the range, newest first").toEqual(spine);
    expect(res.hasNext).toBe(false);
    expect(heard).toEqual([{ g: "daily", k: spine }]);
    const fill = net.analytic("req", "MetricData").find((r) => r.body?.groupBy === "GROUP_TYPE_DAILY");
    expect(fill?.body?.keys, "the fill asks the spine's days").toEqual({ days: { days: spine } });
    expectScoped("daily");

    const sales = M.sales.filter(inRange);
    for (const day of spine) {
      expectBody(res.cells[SALES][day], salesBody(sales.filter((s) => s.day === day)), `day ${day}`);
    }
    for (const quiet of [D(-2), D(-4), D(-6)]) {
      expectBody(res.cells[SALES][quiet], zeroOf(SALES_F), `quiet day ${quiet}: every figure present and 0`);
    }
    const summed = sumBodies(spine.map((day) => res.cells[SALES][day]), SALES_F);
    expectBody(summed, res.summary[SALES], "Σ the days = the headline");
    expect(res.summary[SALES].revenue).toBe(salesBody(sales).revenue);
    expect(res.summary[SALES].sales_count).toBe(4);

    // Ascending: the same days, oldest first.
    const asc = await loadRows({ ...req, sort: { by: "key", dir: "asc" } });
    expect(asc.res.keys).toEqual([...spine].reverse());

    // With Ready stock beside it: a position is not summed — the headline is the newest day's.
    net.clear();
    const both = await loadReport({ ...req, metricIds: [SALES, READY] });
    await net.settle();
    expect(net.analytic("req", "MetricSearch")).toEqual([]);
    for (const day of spine) expectBody(both.res.cells[READY][day], readyAt(M, day), `Ready stock at the close of ${day}`);
    expectBody(both.res.summary[READY], both.res.cells[READY][D(-1)], "Ready stock headline = the newest day's body");
    expect(both.res.summary[READY].units).toBe(18);
    const unitsSum = spine.reduce((a, day) => a + both.res.cells[READY][day].units, 0);
    expect(unitsSum, "(the days' units added up would be another number)").not.toBe(both.res.summary[READY].units);
    // Today's sale and today's lot are outside the range: the newest day is the range's end, not now.
    expect(both.res.summary[READY].units).not.toBe(readyAt(M, M.seededOn).units);
    expectBody(both.res.summary[SALES], res.summary[SALES], "the sales headline is unchanged by adding a metric");
  });

  test("scenario 4: weekly (and monthly) group over a range starting mid-week — the oldest key is the period's first day before the range, and the server answers it", async () => {
    const from = [D(-6), D(-5)].find((d) => parseDay(d).getDay() !== 1)!;
    const range = { from, to: D(-1) };
    const monday = dayKey(mondayOf(parseDay(from)));
    expect(monday < from, `${from} is mid-week, its Monday ${monday} is before it`).toBe(true);
    const sales = M.sales.filter((s) => s.day >= from && s.day <= range.to);

    const { res } = await loadReport({ groupBy: "weekly", metricIds: [SALES], filters: range, sort: { by: "key", dir: "asc" }, page: 0, pageSize: 25 });
    await net.settle();
    expect(net.analytic("req", "MetricSearch")).toEqual([]);
    expectScoped("weekly", range);
    expect(res.keys[0], "the oldest key: the Monday before the range starts").toBe(monday);
    const mondays: string[] = [];
    for (let m = parseDay(monday); dayKey(m) <= range.to; m = addDays(m, 7)) mondays.push(dayKey(m));
    expect(res.keys, "one key per week the range touches").toEqual(mondays);

    // The server answered that key with figures (not left out → {}), counting only the range's days of that week.
    const fill = net.analytic("res", "MetricData").find((r) => {
      const d0 = (r.body?.metricDatas as Array<Record<string, { items?: Record<string, unknown> }>>)?.[0];
      return d0?.salesByKey !== undefined;
    });
    expect(Object.keys(fill?.body ? ((fill.body.metricDatas as Array<Record<string, { items: object }>>)[0].salesByKey.items) : {}), "the server's answer carries every week").toEqual(expect.arrayContaining(mondays));
    for (const wk of mondays) {
      const sunday = dayKey(addDays(parseDay(wk), 6));
      expectBody(res.cells[SALES][wk], salesBody(sales.filter((s) => s.day >= wk && s.day <= sunday)), `week of ${wk}`);
    }
    expectBody(sumBodies(mondays.map((k) => res.cells[SALES][k]), SALES_F), res.summary[SALES], "Σ weeks = headline");

    // The same rule by month: the first key is the 1st of the month holding `from`.
    const mfrom = [D(-6), D(-5)].find((d) => !d.endsWith("-01"))!;
    const month = await loadRows({ groupBy: "monthly", metricIds: [SALES], filters: { from: mfrom, to: D(-1) }, sort: { by: "key", dir: "asc" }, page: 0, pageSize: 25 });
    expect(month.res.keys[0]).toBe(`${mfrom.slice(0, 7)}-01`);
    expect(Object.keys(month.res.cells[SALES][month.res.keys[0]]).sort(), "the server answers the month's first day").toEqual([...SALES_F].sort());
  });

  test("scenario 5: a cashier filter on a time group — the same keys, the figures shrink to that cashier's", async () => {
    const base: RowsReq = { groupBy: "daily", metricIds: [SALES, ITEMS], filters: RANGE(), sort: { by: "key", dir: "desc" }, page: 0, pageSize: 25 };
    const all = await loadReport(base);
    net.clear();
    const c1 = M.cashiers.C1.id;
    const mine = await loadReport({ ...base, filters: { ...RANGE(), user: c1 } });
    await net.settle();

    expect(mine.res.keys, "filters narrow numbers, never keys").toEqual(all.res.keys);
    for (const r of net.analytic("req")) {
      expect(r.body?.filters, `${r.svc}/${r.method} sends the user filter`).toContainEqual({ userFilter: { userId: c1 } });
    }
    const sales = M.sales.filter(inRange);
    const c1Sales = sales.filter((s) => s.cashier === "C1");
    for (const day of mine.res.keys) {
      const ofDay = c1Sales.filter((s) => s.day === day);
      expectBody(mine.res.cells[SALES][day], salesBody(ofDay), `C1's sales on ${day}`);
      expectBody(mine.res.cells[ITEMS][day], itemsBody(ofDay), `C1's item figures on ${day}`);
    }
    expectBody(mine.res.cells[SALES][D(-3)], zeroOf(SALES_F), "the day only C2 sold reads 0 for C1");
    expect(mine.res.cells[SALES][D(-1)].revenue).toBeLessThan(all.res.cells[SALES][D(-1)].revenue);
    expectBody(mine.res.summary[SALES], salesBody(c1Sales), "C1's headline");
    expectBody(mine.res.summary[ITEMS], itemsBody(c1Sales), "C1's item headline");

    // Ready stock cannot be narrowed by user: with it chosen the report sends no user filter (state.ts).
    const sent = await vp.evaluate(
      ({ qs }) => {
        const dl = (window as unknown as W).__dl;
        const st = dl.url.parseReportState(new URLSearchParams(qs));
        return { filters: dl.state.reportFilters(st), req: dl.state.reportRequest(st) };
      },
      { qs: `g=daily&m=${SALES},${READY}&r=${D(-6)}..${D(-1)}&user=${c1}` },
    );
    expect(sent.filters, "user dropped: not every chosen metric supports it").toEqual(RANGE());
    net.clear();
    await loadReport((sent.req as { rows: RowsReq }).rows);
    await net.settle();
    for (const r of net.analytic("req")) expect(r.body?.filters).not.toContainEqual({ userFilter: { userId: c1 } });
  });

  test("scenario 6: as_of — set, not in the future, and the report's is the OLDER of the two services' answers", async () => {
    const req: RowsReq = { groupBy: "daily", metricIds: [SALES, READY], filters: RANGE(), sort: { by: "key", dir: "desc" }, page: 0, pageSize: 25 };
    const asOfs = () =>
      net
        .analytic("res", "MetricData")
        .map((r) => ({ svc: r.svc, asOf: Number(r.body?.asOfUnix ?? 0) }));

    const before = Math.floor(Date.now() / 1000);
    const { res } = await loadReport(req);
    const after = Math.ceil(Date.now() / 1000);
    await net.settle();
    const seen = asOfs();
    expect(seen.length, "two headline answers and two fills").toBe(4);
    expect(res.asOfUnix, "as_of is set").toBeDefined();
    expect(Number.isInteger(res.asOfUnix)).toBe(true);
    expect(res.asOfUnix!, "as_of is not in the future").toBeLessThanOrEqual(after);
    expect(res.asOfUnix!, "nothing is pending: as_of is about now").toBeGreaterThan(before - 120);
    expect(res.asOfUnix, `the oldest answer: ${show(seen)}`).toBe(Math.min(...seen.map((s) => s.asOf)));

    // Make one service's answers older on the wire: the report follows the older one, whichever it is.
    for (const [older, svc] of [
      [3_600, STOCK_SVC],
      [7_200, SALE_SVC],
    ] as const) {
      await vp.route(`**/api/${svc}/MetricData`, async (route) => {
        const response = await route.fetch();
        const json = (await response.json()) as { asOfUnix?: string };
        json.asOfUnix = String(Number(json.asOfUnix ?? 0) - older);
        await route.fulfill({ response, json });
      });
      try {
        net.clear();
        const r = await loadReport(req);
        await net.settle();
        const s = asOfs();
        const olderOnes = s.filter((x) => x.svc === svc).map((x) => x.asOf);
        const newerOnes = s.filter((x) => x.svc !== svc).map((x) => x.asOf);
        expect(Math.max(...olderOnes), `${svc} answered older`).toBeLessThan(Math.min(...newerOnes));
        expect(r.res.asOfUnix, `${svc} is ${older}s older: the report says so`).toBe(Math.min(...olderOnes));
        // The headline and the rows alone each keep their own oldest too.
        net.clear();
        const h = await loadHeadline({ groupBy: "daily", metricIds: [SALES, READY], filters: RANGE() });
        await net.settle();
        expect(h.asOfUnix).toBe(Math.min(...asOfs().map((x) => x.asOf)));
      } finally {
        await vp.unroute(`**/api/${svc}/MetricData`);
      }
    }
  });

  test("scenario 7: has_next — a page holding exactly the last rows says no next page (searched id group and time spine)", async () => {
    const items = (page: number, pageSize: number): RowsReq => ({ groupBy: "product", metricIds: [ITEMS], filters: RANGE(), sort: itemsSort(), page, pageSize });
    const exact = await loadRows(items(0, 3));
    expect(exact.res.keys).toHaveLength(3);
    expect(exact.res.hasNext, "3 sold products, page size 3").toBe(false);
    const short = await loadRows(items(0, 2));
    expect(short.res.hasNext).toBe(true);
    const last = await loadRows(items(1, 2));
    expect([last.res.keys.length, last.res.hasNext]).toEqual([1, false]);
    const beyond = await loadRows(items(2, 2));
    expect([beyond.res.keys, beyond.res.hasNext]).toEqual([[], false]);

    // Ranked by Ready stock: however many rows the stock service has, a page of exactly that many is the last.
    const units = (page: number, pageSize: number): RowsReq => ({ groupBy: "product", metricIds: [READY], filters: RANGE(), sort: unitsSort(), page, pageSize });
    const everything = await loadRows(units(0, 200));
    const n = everything.res.keys.length;
    expect(n).toBeGreaterThanOrEqual(3);
    expect((await loadRows(units(0, n))).res.hasNext, `page size = ${n} rows`).toBe(false);
    expect((await loadRows(units(0, n - 1))).res.hasNext, `page size = ${n - 1}`).toBe(true);

    // The time spine: 6 days.
    const spine = (page: number, pageSize: number): RowsReq => ({ groupBy: "daily", metricIds: [SALES], filters: RANGE(), sort: { by: "key", dir: "desc" }, page, pageSize });
    net.clear();
    expect((await loadRows(spine(0, 6))).res.hasNext, "6 days, page size 6").toBe(false);
    expect((await loadRows(spine(0, 3))).res.hasNext).toBe(true);
    const p1 = await loadRows(spine(1, 3));
    expect([p1.res.keys, p1.res.hasNext]).toEqual([[D(-4), D(-5), D(-6)], false]);
    const p5 = await loadRows(spine(1, 5));
    expect([p5.res.keys, p5.res.hasNext]).toEqual([[D(-6)], false]);
    await net.settle();
    expect(net.analytic("req", "MetricSearch"), "the spine never searches").toEqual([]);
  });

  test("provider contract on the wire: a key the answer leaves out has NO figures; a slot answered by another metric fails loudly", async () => {
    const req: RowsReq = { groupBy: "product", metricIds: [ITEMS, READY], filters: RANGE(), sort: itemsSort(), page: 0, pageSize: 25 };
    const left = pid("P2");
    await vp.route(`**/api/${STOCK_SVC}/MetricData`, async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as { metricDatas: Array<{ readyStockByKey?: { items: Record<string, unknown> } }> };
      delete json.metricDatas[0]?.readyStockByKey?.items[left];
      await route.fulfill({ response, json });
    });
    try {
      const { res } = await loadRows(req);
      expect(res.keys).toContain(left);
      expect(res.cells[READY][left], "left out: {} (the table's \"—\"), never zeros").toEqual({});
      expect(res.cells[READY][pid("P1")].units).toBe(readyAt(M, D(-1), pid("P1")).units);
    } finally {
      await vp.unroute(`**/api/${STOCK_SVC}/MetricData`);
    }

    // The sale service answering its two metrics in the wrong order: the rows and the headline both refuse.
    await vp.route(`**/api/${SALE_SVC}/MetricData`, async (route) => {
      const response = await route.fetch();
      const json = (await response.json()) as { metricDatas: unknown[] };
      json.metricDatas.reverse();
      await route.fulfill({ response, json });
    });
    try {
      const daily: RowsReq = { groupBy: "daily", metricIds: [SALES, ITEMS], filters: RANGE(), sort: { by: "key", dir: "desc" }, page: 0, pageSize: 25 };
      expect(await failureOf("loadRows", daily), "rows").toMatch(/metrics\/sales: a row answered pos_iface\.v1\.SalesItemsMetric/);
      expect(await failureOf("loadHeadline", daily), "headline").toMatch(/metrics\/sales: the headline answered pos_iface\.v1\.SalesItemsMetric/);
      expect(await failureOf("loadReport", daily), "report").toMatch(/answered/);
    } finally {
      await vp.unroute(`**/api/${SALE_SVC}/MetricData`);
    }

    // A metric the group cannot read is never asked (an old link might name it).
    net.clear();
    const none = await loadReport({ ...req, metricIds: [SALES], sort: { by: "field", metricId: SALES, field: "revenue", dir: "desc" } });
    await net.settle();
    expect(none.res.keys).toEqual([]);
    expect(none.res.summary).toEqual({});
    expect(net.analytic("req"), "Sales cannot be read by product: nothing asked").toEqual([]);
  });

  test("the URL drives the request: a report link → reportRequest → the same rows as scenario 1; remembered reports in this browser", async () => {
    const qs = `g=product&m=${ITEMS},${READY}&r=${D(-6)}..${D(-1)}&s=${ITEMS}:item_revenue:desc&n=2`;
    const out = await vp.evaluate(
      ({ qs }) => {
        const dl = (window as unknown as W).__dl;
        const st = dl.url.parseReportState(new URLSearchParams(qs));
        return { req: dl.state.reportRequest(st), link: String(dl.url.formatReportState(st)) };
      },
      { qs },
    );
    const rows = (out.req as { rows: RowsReq }).rows;
    expect(rows.filters, "an absolute link range is exactly those local days").toEqual(RANGE());
    expect(rows).toMatchObject({ groupBy: "product", metricIds: [ITEMS, READY], sort: itemsSort(), page: 0, pageSize: 2 });
    expect(new URLSearchParams(out.link).toString()).toBe(new URLSearchParams(qs).toString());
    const { res } = await loadReport(rows);
    expect(res.keys).toEqual([pid("P1"), pid("P2")]);
    expect(res.hasNext).toBe(true);

    // The catalogue offers only groups some served metric reads: Account since the finance metric (Cash flow) shipped.
    // A link naming Account opens by account and drops a metric that cannot be split into accounts (Sales); a group
    // no metric reads still falls back to daily.
    const groups = await vp.evaluate(() => {
      const dl = (window as unknown as W).__dl;
      const st = dl.url.parseReportState(new URLSearchParams("g=account&m=metrics/sales"));
      const fin = dl.url.parseReportState(new URLSearchParams("g=account&m=metrics/sales,metrics/finance/accounts"));
      const bogus = dl.url.parseReportState(new URLSearchParams("g=branch&m=metrics/sales"));
      return {
        offered: dl.catalogue.tableGroups(),
        account: (st as { groupBy: string; metricIds: string[] }).groupBy,
        accountMetrics: (st as { metricIds: string[] }).metricIds,
        finMetrics: (fin as { metricIds: string[] }).metricIds,
        bogus: (bogus as { groupBy: string }).groupBy,
      };
    });
    expect(groups.offered).toEqual(["daily", "weekly", "monthly", "yearly", "product", "user", "customer", "account"]);
    expect(groups.account, "an account link opens by account").toBe("account");
    expect(groups.accountMetrics, "Sales can't be split into accounts: dropped").toEqual([]);
    expect(groups.finMetrics, "Cash flow can: kept").toEqual(["metrics/finance/accounts"]);
    expect(groups.bogus, "a group no metric reads falls back to daily").toBe("daily");

    // remembered.ts with the browser's real localStorage.
    const key = `dl-test-${M.marker}`;
    const r = await vp.evaluate(
      ({ key, qs }) => {
        const dl = (window as unknown as W).__dl;
        const k = dl.remembered.rememberedKey(key) as string;
        const bare = new URLSearchParams("");
        const first = String(dl.remembered.openingParams(bare, k));
        const st = dl.url.parseReportState(new URLSearchParams(qs));
        dl.remembered.rememberReport(k, { ...(st as object), page: 3 });
        const stored = localStorage.getItem(k);
        const second = String(dl.remembered.openingParams(bare, k));
        const linkWins = dl.remembered.openingParams(new URLSearchParams("g=daily"), k);
        const dflt = dl.url.parseReportState(new URLSearchParams(dl.remembered.DEFAULT_REPORT_PARAMS as unknown as string));
        dl.remembered.rememberReport(k, dflt);
        const afterDefault = localStorage.getItem(k);
        dl.remembered.forgetReport(k);
        return { k, first, stored, second, linkWins, afterDefault };
      },
      { key, qs },
    );
    expect(r.k).toBe(`justmart_analytics_report_v1:${key}`);
    expect(r.first, "nothing remembered: the default").toBe("g=daily&m=metrics%2Fsales&r=30d");
    expect(r.stored, "stored as its link, on page 0").toBe(new URLSearchParams(qs).toString());
    expect(r.second, "a bare open reopens it").toBe(new URLSearchParams(qs).toString());
    expect(r.linkWins, "a link carrying a report wins").toBeNull();
    expect(r.afterDefault, "back to the default forgets it").toBeNull();
  });

  test("prefetchRefs fills the very cache entry the name hooks read (deduped, sorted, blanks dropped)", async () => {
    const ids = [pid("P2"), "", pid("P1"), pid("P2")];
    const sorted = [pid("P1"), pid("P2")].sort();
    const out = await vp.evaluate(
      async ({ ids, sorted, user, customer }) => {
        const dl = (window as unknown as W).__dl;
        const qc = dl.qc.queryClient as unknown as { getQueryData(k: unknown[]): unknown; fetchQuery(o: unknown): Promise<unknown> };
        const wait = async (k: unknown[]) => {
          for (let i = 0; i < 100 && qc.getQueryData(k) === undefined; i++) await new Promise((r) => setTimeout(r, 50));
          return qc.getQueryData(k) as Array<{ id: string; name?: string }> | undefined;
        };
        dl.refs.prefetchRefs(qc, "product", ids);
        const products = await wait(["productRefs", sorted]);
        dl.refs.prefetchRefs(qc, "product", [...sorted].reverse()); // the same entry, still fresh: no second call
        dl.refs.prefetchRefs(qc, "user", [user]);
        const users = await wait(["userRefs", [user]]);
        dl.refs.prefetchRefs(qc, "customer", [customer, ""]);
        const customers = await wait(["customerRefs", [customer]]);
        dl.refs.prefetchRefs(qc, "account", [""]); // only a blank: nothing to ask
        await new Promise((r) => setTimeout(r, 300));
        return { products, users, customers };
      },
      { ids, sorted, user: M.cashiers.C1.id, customer: M.customer.id },
    );
    await net.settle();
    expect(out.products?.map((p) => p.name).sort()).toEqual([M.products.P1.name, M.products.P2.name].sort());
    expect(out.users?.map((u) => u.name)).toEqual([M.cashiers.C1.name]);
    expect(out.customers?.map((c) => c.name)).toEqual([M.customer.name]);
    // (The dashboard behind the harness may resolve its own names: only calls naming the seed's ids count.)
    const mine = new Set([...sorted, M.cashiers.C1.id, M.customer.id]);
    const resolves = net.log.filter(
      (e) =>
        e.kind === "req" &&
        e.method.startsWith("Resolve") &&
        ((e.body?.ids ?? []) as string[]).some((id) => mine.has(id)),
    );
    expect(resolves.map((r) => `${r.method} ${show(r.body)}`), "one call per domain, ids deduped + sorted, blanks dropped").toEqual([
      `ResolveProducts ${show({ ids: sorted })}`,
      `ResolveUsers ${show({ ids: [M.cashiers.C1.id] })}`,
      `ResolveCustomers ${show({ ids: [M.customer.id] })}`,
    ]);
    expect(net.log.filter((e) => e.kind === "req" && e.method === "ResolveAccounts"), "a blank-only prefetch asks nothing").toEqual([]);
  });
});

// =====================================================================================================================

test.describe("names still resolve on the pages that share refs.ts (smoke)", () => {
  test.skip(PHASE !== "verify" || !MANIFEST, "needs JUSTMART_DL_PHASE=verify and JUSTMART_DL_MANIFEST");
  test.describe.configure({ timeout: 90_000 });

  test("scenario 8: orders (customer + cashier names), batches (product names), finance (account names)", async ({ page, request }) => {
    M = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Manifest;
    const owner = await ownerToken(request);
    const s1 = M.sales.find((s) => s.key === "s1")!.sale;
    const C1 = M.cashiers.C1.name;
    const C2 = M.cashiers.C2.name;

    await page.goto("/");
    await page.evaluate((w) => localStorage.setItem("justmart_warehouse_id", w), M.warehouseId);

    // OrderDetail: customer (useCustomerRefs) + cashier (useUserRefs) + products.
    await page.goto(`/orders/${s1.id}`);
    await expect(page.getByText(M.customer.name, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(C1, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(M.products.P1.name, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(M.products.P2.name, { exact: true }).first()).toBeVisible();

    // Orders list: the "Created by" names (useUserRefs).
    await page.goto("/orders");
    await expect(page.getByRole("cell", { name: C1, exact: true }).first()).toBeVisible();
    await expect(page.getByRole("cell", { name: C2, exact: true }).first()).toBeVisible();

    // Batches: product names come only from useProductRefs (the lot row carries the id).
    await page.goto("/inventory/batches");
    for (const k of ["P1", "P2", "P4"]) {
      await expect(page.getByRole("cell", { name: M.products[k].name, exact: true }).first(), `${k}'s lot names its product`).toBeVisible();
    }

    // Finance: a transfer's counter-account, the report's rows, a warehouse's takings accounts (useAccountRefs).
    const run = marker();
    const F = "finance_iface.v1.FinanceService";
    const kas = (await call<{ account: { id: string } }>(request, owner, `${F}/CreateAccount`, {
      type: "ACCOUNT_TYPE_CASH",
      name: `DL ${run} Kas`,
      openingBalance: "50000",
    })).account.id;
    const bank = (await call<{ account: { id: string } }>(request, owner, `${F}/CreateAccount`, {
      type: "ACCOUNT_TYPE_BANK",
      name: `DL ${run} BCA`,
      provider: "BCA",
      accountNumber: "1234567890",
    })).account.id;
    await call(request, owner, `${F}/TransferFunds`, { fromAccountId: kas, toAccountId: bank, amount: "12000", note: "dl smoke" });
    await call(request, owner, `${F}/SetWarehouseAccounts`, { warehouseId: M.warehouseId, cashAccountId: kas, nonCashAccountId: bank });

    await page.goto(`/finance/accounts/${bank}`);
    await expect(page.getByText(`DL ${run} Kas`, { exact: true }).first(), "the statement names the counter-account").toBeVisible();
    await page.goto("/finance/report");
    await expect(page.getByRole("cell", { name: `DL ${run} Kas`, exact: true }).first()).toBeVisible();
    await expect(page.getByRole("cell", { name: `DL ${run} BCA`, exact: true }).first()).toBeVisible();
    await page.goto(`/warehouses/${M.warehouseId}`);
    await expect(page.getByText(`DL ${run} Kas`, { exact: true }).first(), "takings: cash account").toBeVisible();
    await expect(page.getByText(`DL ${run} BCA`, { exact: true }).first(), "takings: non-cash account").toBeVisible();
  });
});
