import fs from "node:fs";

import type { APIRequestContext, Browser, BrowserContext, Page, Request } from "@playwright/test";

import {
  addDays,
  call,
  createCashier,
  createCustomer,
  createWarehouse,
  dayKey,
  login,
  marker,
  me,
  ownerToken,
  type ProductRec,
  rpc,
  type SaleRec,
  sell,
  today,
} from "./_saleReport";
import { addLot, createProduct } from "./_stockReport";
import { expect, OWNER, test } from "./_helpers";

// Analytics revamp, the REPORT PAGE (/analytics: routes/analytics/AnalyticsReport.tsx and its parts) driven from the
// user's side against the real binary, the real SaleAnalyticService / StockAnalyticService and a shop with history.
//
// A live server books every sale "now", so the history is made in three steps (the same flow as
// analytics-data-layer.spec.ts, and its backdate script):
//
//   1. seed     JUSTMART_RP_PHASE=seed, server running on a fresh database: one warehouse, 28 products, two cashiers,
//               an Admin (PHARMACIST), an APOTEKER, two customers, five sales; writes the manifest
//               (JUSTMART_RP_MANIFEST) naming the local time each lot's arrival and each sale is to be dated at.
//   2. date     server stopped, every outbox row done:
//                 python analytics-data-layer.backdate.py <manifest> <justmart.db>
//               moves the lots' PURCHASE movements and the sales (with their SALE movements) and drops the 'sale'
//               and 'stock' rows of analytic_report_builds, so the next boot rebuilds both report tables.
//   3. verify   JUSTMART_RP_PHASE=verify on the same database (rebooted): one test per acceptance scenario of the card.
//
// The history, relative to the seed day S (the default report reads S-29 .. S):
//   S-29 07:mm  a lot of every product arrives (40 units each)
//   S-27 10:00  s1 cashier C1, customer K1: P01 x2, P02 x1          <- page 2 of the default Day table (S-25 .. S-29)
//   S-12 11:00  s2 cashier C2, walk-in: every product x1            <- 28 products sold: a Product table has 2 pages
//   S-5  14:00  s3 cashier C1, customer K2: P03 x3, fee 2000, cart discount 1000
//   S-1  09:00  s4 cashier C2, walk-in: P01 x2, line discount 500
//   S    now    s5 cashier C1, customer K1: P02 x2
//
// Every page is opened with the spec's own warehouse as the active one (X-Warehouse-Id), so its figures are exact
// whatever else the database holds. The UI runs in the default (English) locale. Without the phase variable the whole
// file is skipped.

const PHASE = process.env.JUSTMART_RP_PHASE ?? "";
const MANIFEST = process.env.JUSTMART_RP_MANIFEST ?? "";
const PASSWORD = "Test1234!";

const SALE_SVC = "pos_iface.v1.SaleAnalyticService";
const STOCK_SVC = "inventory_iface.v1.StockAnalyticService";
const SALES = "metrics/sales";
const ITEMS = "metrics/sales/items";
const READY = "metrics/stock/ready";

const WORDS = [
  "Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliett", "Kilo", "Lima", "Mike",
  "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango", "Uniform", "Victor", "Whiskey", "Xray", "Yankee",
  "Zulu", "Omega", "Sigma",
];

type Person = { id: string; name: string; email: string };
type Seeded = { key: string; day: string; cashier: "C1" | "C2"; sale: SaleRec };
type Manifest = {
  seededOn: string;
  marker: string;
  warehouseId: string;
  ownerId: string;
  products: Record<string, ProductRec>;
  cashiers: Record<"C1" | "C2", Person>;
  admin: Person;
  apoteker: Person;
  customers: Record<"K1" | "K2", { id: string; name: string }>;
  sales: Seeded[];
  movements: Array<{ batchId: string; type: string; at: string }>;
  saleDates: Array<{ saleId: string; at: string }>;
};

// =====================================================================================================================
// 1. seed
// =====================================================================================================================

test.describe("analytics report page — seed", () => {
  test.skip(PHASE !== "seed" || !MANIFEST, "needs JUSTMART_RP_PHASE=seed and JUSTMART_RP_MANIFEST");

  test("seed: 28 products, two cashiers, two customers, five sales over the last 30 days", async ({ request }) => {
    test.setTimeout(300_000);
    const owner = await ownerToken(request);
    const ownerId = await me(request, owner);
    const m = marker();
    const S = today();
    const d = (n: number) => dayKey(addDays(S, n));
    const at = (n: number, hm: string) => `${d(n)} ${hm}:00`;
    const pad = (n: number) => String(n).padStart(2, "0");

    const W = await createWarehouse(request, owner, `RP${m}`, `RP ${m} Gudang`);

    const products: Record<string, ProductRec> = {};
    const movements: Manifest["movements"] = [];
    for (let i = 1; i <= 28; i++) {
      const k = `P${pad(i)}`;
      const sku = `RP-${m}-${k}`;
      const name = `RP ${m} ${WORDS[i - 1]}`;
      const price = 5_000 - i * 100;
      const cost = Math.round(price * 0.6);
      const p = await createProduct(request, owner, sku, name, price);
      products[k] = { id: p.id, sku, name, price, cost };
      const batchId = await addLot(request, owner, W, p.id, `${sku}-L1`, cost, 40);
      movements.push({ batchId, type: "PURCHASE", at: at(-29, `07:${pad(i)}`) });
    }

    const c1 = await createCashier(request, owner, `${m}A`, [W]);
    const c2 = await createCashier(request, owner, `${m}B`, [W]);

    const createUser = async (role: string, email: string, name: string) => {
      const r = await call<{ user: { id: string } }>(request, owner, "user_iface.v1.UserService/CreateUser", {
        email,
        name,
        password: PASSWORD,
        role,
      });
      await call(request, owner, "warehouse_iface.v1.WarehouseService/GrantWarehouseAccess", {
        userId: r.user.id,
        warehouseId: W,
        isDefault: false,
      });
      return { id: r.user.id, name, email };
    };
    const admin = await createUser("ROLE_PHARMACIST", `rp-admin-${m.toLowerCase()}@e2e.local`, `RP Admin ${m}`);

    // APOTEKER can only be assigned in pharmacy mode: switch, create, and put the shop back in retail.
    const before = await call<{ settings?: Record<string, unknown> }>(
      request,
      owner,
      "settings_iface.v1.SettingsService/GetSettings",
      {},
    );
    const s = before.settings ?? {};
    const keep = {
      lowStockThreshold: s.lowStockThreshold ?? 0,
      appTitle: s.appTitle ?? "",
      refundWindowDays: s.refundWindowDays ?? 0,
    };
    let apoteker: Person;
    try {
      await call(request, owner, "settings_iface.v1.SettingsService/UpdateSettings", {
        ...keep,
        businessType: "BUSSINESS_TYPE_PHARMACY_SHOP",
      });
      apoteker = await createUser("ROLE_APOTEKER", `rp-apoteker-${m.toLowerCase()}@e2e.local`, `RP Apoteker ${m}`);
    } finally {
      await call(request, owner, "settings_iface.v1.SettingsService/UpdateSettings", {
        ...keep,
        businessType: "BUSSINESS_TYPE_RETAIL",
      });
    }

    const k1 = { id: await createCustomer(request, owner, `RP ${m} Pelanggan Satu`), name: `RP ${m} Pelanggan Satu` };
    const k2 = { id: await createCustomer(request, owner, `RP ${m} Pelanggan Dua`), name: `RP ${m} Pelanggan Dua` };

    const P = products;
    const sales: Seeded[] = [];
    const saleDates: Manifest["saleDates"] = [];
    const sold = async (
      key: string,
      cashier: "C1" | "C2",
      n: number | null,
      hm: string,
      lines: Array<[string, number]>,
      opts = {},
    ) => {
      const token = cashier === "C1" ? c1.token : c2.token;
      const sale = await sell(request, token, W, lines.map(([k, qty]) => ({ product: P[k], qty })), opts);
      sales.push({ key, cashier, day: n === null ? d(0) : d(n), sale });
      if (n !== null) saleDates.push({ saleId: sale.id, at: at(n, hm) });
    };
    // In the order the history reads (one lot per product, so FEFO has no choice to make).
    await sold("s1", "C1", -27, "10:00", [["P01", 2], ["P02", 1]], { customerId: k1.id });
    await sold("s2", "C2", -12, "11:00", Object.keys(P).map((k) => [k, 1] as [string, number]));
    await sold("s3", "C1", -5, "14:00", [["P03", 3]], { customerId: k2.id, fee: 2_000, cartDiscount: 1_000 });
    await sold("s4", "C2", -1, "09:00", [["P01", 2]], { lineDiscount: { productId: P.P01.id, amount: 500 } });
    await sold("s5", "C1", null, "", [["P02", 2]], { customerId: k1.id });

    const manifest: Manifest = {
      seededOn: d(0),
      marker: m,
      warehouseId: W,
      ownerId,
      products,
      cashiers: {
        C1: { id: c1.id, name: `SR Cashier ${m}A`, email: c1.email },
        C2: { id: c2.id, name: `SR Cashier ${m}B`, email: c2.email },
      },
      admin,
      apoteker: apoteker!,
      customers: { K1: k1, K2: k2 },
      sales,
      movements,
      saleDates,
    };
    fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
    expect(sales.map((x) => x.sale.cashierId)).toEqual([c1.id, c2.id, c1.id, c2.id, c1.id]);
    expect(sales[2].sale.discount, "s3 carries the cart discount").toBe(1_000);
    expect(sales[3].sale.discount, "s4 carries the line discount").toBe(500);
  });
});

// =====================================================================================================================
// 3. verify — helpers
// =====================================================================================================================

let manifestCache: Manifest | null = null;
function man(): Manifest {
  manifestCache ??= JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Manifest;
  return manifestCache;
}

/** The local day n days from the seed day (the verify runs on the seed day; checked in beforeAll). */
function dayN(n: number): string {
  return dayKey(addDays(today(), n));
}
const FROM_30 = () => dayN(-29);
const TO = () => dayN(0);

type Kind = "money" | "count";
type FieldSpec = { name: string; json: string; label: string; kind: Kind };
const F = (name: string, json: string, label: string, kind: Kind): FieldSpec => ({ name, json, label, kind });
const FIELDS: Record<string, FieldSpec[]> = {
  [SALES]: [
    F("revenue", "revenue", "Revenue", "money"),
    F("cogs", "cogs", "COGS", "money"),
    F("profit", "profit", "Profit", "money"),
    F("sales_count", "salesCount", "Sales", "count"),
    F("service_fee", "serviceFee", "Service fee", "money"),
    F("discount", "discount", "Discount", "money"),
  ],
  [ITEMS]: [
    F("item_revenue", "itemRevenue", "Item revenue", "money"),
    F("cogs", "cogs", "COGS", "money"),
    F("gross_profit", "grossProfit", "Gross profit", "money"),
    F("qty_sold", "qtySold", "Units sold", "count"),
  ],
  [READY]: [
    F("units", "units", "Units on hand", "count"),
    F("value", "value", "Stock value", "money"),
    F("ongoing", "ongoing", "On order", "count"),
    F("expiring_units", "expiringUnits", "Expiring units (30d)", "count"),
    F("expiring_value", "expiringValue", "Expiring value (30d)", "money"),
  ],
};
const SVC_OF: Record<string, string> = { [SALES]: SALE_SVC, [ITEMS]: SALE_SVC, [READY]: STOCK_SVC };

const MONEY = new Intl.NumberFormat("en-US", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const DAY_FMT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const norm = (s: string) => s.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
const fmt = (kind: Kind, v: number) => norm(kind === "money" ? MONEY.format(v) : WHOLE.format(v));
/** A figure as the page prints it, back to a number ("IDR 9,600" → 9600). */
const parseFigure = (s: string) => Number(norm(s).replace(/[^\d-]/g, "") || "NaN");
/** A local day key as a row of a Day table names it ("Dec 10, 2026"). */
const dayLabel = (key: string) => {
  const [y, mo, d] = key.split("-").map(Number);
  return DAY_FMT.format(new Date(y, mo - 1, d));
};
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const GROUP_PB: Record<string, string> = {
  daily: "GROUP_TYPE_DAILY",
  weekly: "GROUP_TYPE_WEEKLY",
  product: "GROUP_TYPE_PRODUCT",
  user: "GROUP_TYPE_USER",
  customer: "GROUP_TYPE_CUSTOMER",
  summary: "GROUP_TYPE_SUMMARY",
};

// ---- the backend, asked directly (owner token, the spec's warehouse) ------------------------------------------------

type Api = { token: string; request: APIRequestContext };
type Filter = Record<string, unknown>;
const dateF = (from: string, to: string): Filter => ({ dateRangeFilter: { dateMin: from, dateMax: to } });

async function apiSearch(
  api: Api,
  metric: string,
  group: string,
  field: string,
  dir: "desc" | "asc",
  filters: Filter[],
  offset = 0,
  limit = 25,
): Promise<{ keys: string[]; hasNext: boolean }> {
  const r = await rpc(
    api.request,
    api.token,
    `${SVC_OF[metric]}/MetricSearch`,
    {
      groupBy: GROUP_PB[group],
      filters,
      sort: { metricId: metric, field, sortType: dir === "asc" ? "SORT_TYPE_ASC" : "SORT_TYPE_DESC" },
      page: { offset, limit },
    },
    man().warehouseId,
  );
  expect(r.code, `MetricSearch ${metric} ${group}: ${r.message}`).toBe("ok");
  const k = (r.body.keys ?? {}) as { ids?: { ids?: string[] }; days?: { days?: string[] } };
  return { keys: k.days?.days ?? k.ids?.ids ?? [], hasNext: Boolean(r.body.hasNext) };
}

/** One metric's figures by key (or its SUMMARY), every field present (proto JSON leaves a zero out). */
async function apiData(
  api: Api,
  metric: string,
  group: string,
  filters: Filter[],
  keys?: string[],
): Promise<{ summary?: Record<string, number>; items?: Record<string, Record<string, number>> }> {
  const body: Record<string, unknown> = { groupBy: GROUP_PB[group], filters, metricIds: [metric] };
  if (keys) body.keys = group === "daily" || group === "weekly" ? { days: { days: keys } } : { ids: { ids: keys } };
  const r = await rpc(api.request, api.token, `${SVC_OF[metric]}/MetricData`, body, man().warehouseId);
  expect(r.code, `MetricData ${metric} ${group}: ${r.message}`).toBe("ok");
  const d = ((r.body.metricDatas ?? []) as Array<Record<string, unknown>>)[0] ?? {};
  const c = Object.keys(d)[0] ?? "";
  const figures = (raw: unknown) => {
    const o = (raw ?? {}) as Record<string, unknown>;
    return Object.fromEntries(FIELDS[metric].map((f) => [f.name, Number(o[f.json] ?? 0)]));
  };
  if (c.endsWith("Summary")) return { summary: figures(d[c]) };
  const raw = ((d[c] ?? {}) as { items?: Record<string, unknown> }).items ?? {};
  return { items: Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, figures(v)])) };
}

async function ownerApi(request: APIRequestContext): Promise<Api> {
  return { request, token: await ownerToken(request) };
}

// ---- the page ---------------------------------------------------------------------------------------------------------

type DomRow = { key: string; label: string; cells: string[] };
type Tile = { label: string; value: string; caption: string };
type Call = { svc: string; method: string; body: Record<string, unknown> };

/** Opens the page with the spec's warehouse as the active one (every load, a reload included). */
async function useWarehouse(page: Page) {
  await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), man().warehouseId);
}

async function openReport(page: Page, query = "") {
  await page.goto(`/analytics${query}`);
  await expect(page.getByTestId("analytics-shape")).toBeVisible();
}

/** Every analytic RPC the page sends from now on. */
function recordCalls(page: Page): Call[] {
  const calls: Call[] = [];
  page.on("request", (req: Request) => {
    const m = req.url().match(/\/api\/((?:pos|inventory)_iface\.v1\.(?:Sale|Stock)AnalyticService)\/(\w+)$/);
    if (m) calls.push({ svc: m[1], method: m[2], body: (req.postDataJSON() ?? {}) as Record<string, unknown> });
  });
  return calls;
}
const summaryCalls = (calls: Call[], svc: string) =>
  calls.filter((c) => c.svc === svc && c.method === "MetricData" && c.body.groupBy === "GROUP_TYPE_SUMMARY").length;

const tableRowsLoc = (page: Page) => page.locator('[data-testid="metric-table"] tbody tr[data-row-key]');

async function readRows(page: Page): Promise<DomRow[]> {
  return tableRowsLoc(page).evaluateAll((trs) =>
    trs.map((tr) => {
      const cells = [...tr.querySelectorAll("td")].map((td) =>
        (td.textContent ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim(),
      );
      return { key: tr.getAttribute("data-row-key") ?? "", label: cells[0] ?? "", cells: cells.slice(1) };
    }),
  );
}

/** The rows once n of them show, every name resolved (no "—"); read in the same poll that saw them. */
async function rowsWhenLoaded(page: Page, n: number): Promise<DomRow[]> {
  let rows: DomRow[] = [];
  await expect
    .poll(
      async () => {
        rows = await readRows(page);
        return rows.length === n && rows.every((r) => r.label !== "—");
      },
      { timeout: 15_000, message: `${n} rows, every name resolved` },
    )
    .toBe(true);
  return rows;
}

async function readTiles(page: Page): Promise<Tile[]> {
  return page
    .getByTestId("analytics-headline")
    .locator("dl")
    .evaluateAll((dls) =>
      dls.map((dl) => {
        const t = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
        const kids = [...dl.children];
        return { label: t(dl.querySelector("dt")), value: t(kids[1]), caption: t(kids[2]) };
      }),
    );
}

/** Tiles once they carry figures (not "—"). */
async function tilesWhenLoaded(page: Page, n: number): Promise<Tile[]> {
  await expect(page.getByTestId("analytics-headline").locator("dl")).toHaveCount(n);
  await expect.poll(async () => (await readTiles(page)).filter((t) => t.value === "—").length, { timeout: 15_000 }).toBe(0);
  return readTiles(page);
}

function expectTilesEqual(tiles: Tile[], metric: string, summary: Record<string, number>, what: string) {
  for (const f of FIELDS[metric]) {
    const tile = tiles.find((t) => t.label === f.label);
    expect(tile, `${what}: a ${f.label} tile`).toBeDefined();
    expect(tile!.value, `${what}: ${f.label}`).toBe(fmt(f.kind, summary[f.name]));
  }
}

function expectCellsEqual(
  rows: DomRow[],
  metrics: string[],
  items: Record<string, Record<string, Record<string, number>>>,
  what: string,
) {
  for (const row of rows) {
    const expected = metrics.flatMap((m) => FIELDS[m].map((f) => fmt(f.kind, items[m][row.key]?.[f.name] ?? NaN)));
    expect(row.cells, `${what}: the cells of row ${row.label} (${row.key})`).toEqual(expected);
  }
}

const params = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());
const showing = (page: Page) => page.locator("main").getByText(/^Showing \d+–\d+/);
const nextBtn = (page: Page) => page.locator("main").getByRole("button", { name: "Next", exact: true });
const prevBtn = (page: Page) => page.locator("main").getByRole("button", { name: "Prev", exact: true });
const rowsCombo = (page: Page) => page.getByRole("combobox", { name: "Rows", exact: true });
const chip = (page: Page, metric: string) => page.getByTestId(`analytics-chip-${metric.replaceAll("/", "-")}`);

async function pickRows(page: Page, label: string) {
  await rowsCombo(page).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

/** Ticks a metric in the Add metric popover (its category first) and closes it. */
async function addMetric(page: Page, category: "Sales" | "Stock" | "Finance", metric: string) {
  await page.getByTestId("analytics-add-metric").click();
  const menu = page.getByTestId("analytics-metric-menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("button", { name: category, exact: true }).click();
  await menu.getByTestId(`analytics-metric-${metric.replaceAll("/", "-")}`).click();
  await menu.getByRole("button", { name: "Done", exact: true }).click();
  await expect(menu).toBeHidden();
}

/** A storage state signed in as someone else, with the spec's warehouse active. */
function storageFor(baseURL: string, access: string, refresh: string) {
  return {
    cookies: [],
    origins: [
      {
        origin: baseURL,
        localStorage: [
          { name: "justmart_access_token", value: access },
          { name: "justmart_refresh_token", value: refresh },
          { name: "justmart_warehouse_id", value: man().warehouseId },
        ],
      },
    ],
  };
}

async function loginTokens(request: APIRequestContext, email: string): Promise<{ access: string; refresh: string }> {
  const r = await rpc(request, null, "user_iface.v1.AuthService/Login", { email, password: PASSWORD });
  expect(r.code, `login ${email}: ${r.message}`).toBe("ok");
  return { access: String(r.body.accessToken), refresh: String(r.body.refreshToken) };
}

/** The oracle: the seeded sales' Sales figures (independent of the backend). */
function salesOracle(sales: Seeded[]): Record<string, number> {
  const out: Record<string, number> = { revenue: 0, cogs: 0, profit: 0, sales_count: 0, service_fee: 0, discount: 0 };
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

// =====================================================================================================================
// 3. verify — one test per acceptance scenario
// =====================================================================================================================

test.describe("analytics report page", () => {
  test.skip(PHASE !== "verify" || !MANIFEST, "needs JUSTMART_RP_PHASE=verify and JUSTMART_RP_MANIFEST");
  test.describe.configure({ timeout: 120_000 });

  test.beforeAll(() => {
    expect(man().seededOn, "verify runs on the seed day (the history is relative to it)").toBe(dayN(0));
  });

  test("1. sidebar Analytics / bare /analytics opens Sales by day, last 30 days: every day a row, newest first; headline = SUMMARY = every row of every page; no total", async ({
    page,
    request,
  }) => {
    const api = await ownerApi(request);
    const M = man();
    await useWarehouse(page);
    await page.goto("/");
    await page.getByRole("link", { name: "Analytics", exact: true }).click();
    await expect(page.getByTestId("analytics-shape")).toBeVisible();

    // The default report, written into the address bar.
    expect(new URL(page.url()).pathname).toBe("/analytics");
    expect(params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
    await expect(rowsCombo(page)).toHaveText("Day");
    await expect(page.locator('[data-testid^="analytics-chip-"]')).toHaveCount(1);
    await expect(chip(page, SALES)).toContainText("Sales");
    await expect(page.getByTestId("analytics-filters").getByRole("button", { name: "Last 30 days" })).toBeVisible();
    await expect(page.getByTestId("analytics-rows-line")).toHaveText("Rows are all days in the range, newest first.");
    await expect(page.getByTestId("analytics-as-of")).toContainText("Figures as of");

    // Page 1: today back to S-24, newest first, each cell = MetricData of that day.
    const page1 = await rowsWhenLoaded(page, 25);
    const keys1 = Array.from({ length: 25 }, (_, i) => dayN(-i));
    expect(page1.map((r) => r.key)).toEqual(keys1);
    expect(page1.map((r) => r.label)).toEqual(keys1.map(dayLabel));
    const range = [dateF(FROM_30(), TO())];
    const data1 = await apiData(api, SALES, "daily", range, keys1);
    expectCellsEqual(page1, [SALES], { [SALES]: data1.items! }, "page 1");

    // No total: "Showing 1–25", never "of N"; Next while another page follows.
    await expect(showing(page)).toHaveText("Showing 1–25");
    await expect(page.locator("main").getByText(/Showing \d+–\d+ of/)).toHaveCount(0);
    await expect(prevBtn(page)).toBeDisabled();
    await expect(nextBtn(page)).toBeEnabled();

    // The headline: the metric's SUMMARY over the same filters, and the seeded sales themselves.
    const tiles = await tilesWhenLoaded(page, 6);
    expect(tiles.map((t) => t.label)).toEqual(FIELDS[SALES].map((f) => f.label));
    expect(tiles.every((t) => t.caption === ""), "one metric: no caption").toBe(true);
    const summary = (await apiData(api, SALES, "summary", range)).summary!;
    expectTilesEqual(tiles, SALES, summary, "headline vs SUMMARY");
    expectTilesEqual(tiles, SALES, salesOracle(M.sales), "headline vs the seeded sales");

    // Page 2: S-25 .. S-29 (s1 sits on S-27), and no further page.
    await nextBtn(page).click();
    await expect.poll(() => params(page).p).toBe("1");
    const page2 = await rowsWhenLoaded(page, 5);
    const keys2 = Array.from({ length: 5 }, (_, i) => dayN(-25 - i));
    expect(page2.map((r) => r.key)).toEqual(keys2);
    await expect(showing(page)).toHaveText("Showing 26–30");
    await expect(nextBtn(page)).toBeDisabled();
    await expect(prevBtn(page)).toBeEnabled();
    const data2 = await apiData(api, SALES, "daily", range, keys2);
    expectCellsEqual(page2, [SALES], { [SALES]: data2.items! }, "page 2");

    // Every row of every page adds up to the headline; page 1 alone does not (s1 is on page 2).
    FIELDS[SALES].forEach((f, i) => {
      const all = [...page1, ...page2].reduce((a, r) => a + parseFigure(r.cells[i]), 0);
      const first = page1.reduce((a, r) => a + parseFigure(r.cells[i]), 0);
      expect(all, `Σ every row's ${f.label} = the ${f.label} tile`).toBe(summary[f.name]);
      if (f.name === "revenue") expect(first, "page 1 alone is not the headline").toBeLessThan(summary.revenue);
    });
    // The headline did not move with the page.
    expectTilesEqual(await readTiles(page), SALES, summary, "headline on page 2");

    // A page turn is not remembered: the menu's bare entry opens the default again, on page 0.
    await openReport(page);
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
    await expect(showing(page)).toHaveText("Showing 1–25");
  });

  test("2. rows and cells agree with MetricSearch / MetricData; names resolved; walk-in row; a field of two metrics told apart", async ({
    page,
    request,
  }) => {
    const api = await ownerApi(request);
    const M = man();
    const range = [dateF(FROM_30(), TO())];
    const nameOf = new Map(Object.values(M.products).map((p) => [p.id, p.name]));
    await useWarehouse(page);

    // --- Product sales by product, ranked by item revenue (the default sort of an id group) ---
    await openReport(page, `?g=product&m=${ITEMS}&r=30d`);
    await expect(page.getByTestId("analytics-rows-line")).toHaveText(
      "Rows are the products with Product sales in the range, by Item revenue, largest first.",
    );
    await expect(page.getByRole("columnheader", { name: "Item revenue" })).toHaveAttribute("aria-sort", "descending");
    const s1 = await apiSearch(api, ITEMS, "product", "item_revenue", "desc", range, 0, 25);
    expect(s1.keys.length, "28 products sold: a full first page").toBe(25);
    expect(s1.hasNext).toBe(true);
    const p1 = await rowsWhenLoaded(page, 25);
    expect(p1.map((r) => r.key), "rows = MetricSearch's keys, in its order").toEqual(s1.keys);
    expect(p1.map((r) => r.label), "names resolved by id").toEqual(s1.keys.map((k) => nameOf.get(k)));
    expect(p1.some((r) => UUID_RE.test(r.label)), "never a raw id").toBe(false);
    const d1 = await apiData(api, ITEMS, "product", range, s1.keys);
    expectCellsEqual(p1, [ITEMS], { [ITEMS]: d1.items! }, "products page 1");
    expectTilesEqual(await tilesWhenLoaded(page, 4), ITEMS, (await apiData(api, ITEMS, "summary", range)).summary!, "Product sales headline");
    await expect(showing(page)).toHaveText("Showing 1–25");

    await nextBtn(page).click();
    const s2 = await apiSearch(api, ITEMS, "product", "item_revenue", "desc", range, 25, 25);
    expect(s2.keys.length).toBe(3);
    expect(s2.hasNext).toBe(false);
    const p2 = await rowsWhenLoaded(page, 3);
    expect(p2.map((r) => r.key)).toEqual(s2.keys);
    expect(p2.map((r) => r.label)).toEqual(s2.keys.map((k) => nameOf.get(k)));
    expectCellsEqual(p2, [ITEMS], { [ITEMS]: (await apiData(api, ITEMS, "product", range, s2.keys)).items! }, "products page 2");
    await expect(showing(page)).toHaveText("Showing 26–28");
    await expect(nextBtn(page)).toBeDisabled();

    // --- Sales by customer: the walk-in row is a row, named as one ---
    await openReport(page, `?g=customer&m=${SALES}&r=30d`);
    const sc = await apiSearch(api, SALES, "customer", "revenue", "desc", range);
    expect(sc.keys, "walk-in (\"\") is a key of the customer group").toContain("");
    const rc = await rowsWhenLoaded(page, sc.keys.length);
    expect(rc.map((r) => r.key)).toEqual(sc.keys);
    const customerName = (k: string) =>
      k === "" ? "Walk-in customer" : Object.values(M.customers).find((c) => c.id === k)?.name;
    expect(rc.map((r) => r.label)).toEqual(sc.keys.map(customerName));
    expectCellsEqual(rc, [SALES], { [SALES]: (await apiData(api, SALES, "customer", range, sc.keys)).items! }, "customers");

    // --- Sales by cashier: cashiers by name ---
    await openReport(page, `?g=user&m=${SALES}&r=30d`);
    const su = await apiSearch(api, SALES, "user", "revenue", "desc", range);
    const ru = await rowsWhenLoaded(page, su.keys.length);
    expect(ru.map((r) => r.key)).toEqual(su.keys);
    const cashierName = (k: string) => Object.values(M.cashiers).find((c) => c.id === k)?.name;
    expect(ru.map((r) => r.label)).toEqual(su.keys.map(cashierName));

    // --- Two metrics on one Day table: COGS of each, told apart by the column group and the tile caption ---
    await openReport(page, `?g=daily&m=${SALES},${ITEMS}&r=30d`);
    const groupRow = page.locator('[data-testid="metric-table"] thead tr').first();
    await expect(groupRow.locator("th")).toHaveText(["", "Sales", "Product sales"]);
    await expect(groupRow.locator("th").nth(1)).toHaveAttribute("colspan", "6");
    await expect(groupRow.locator("th").nth(2)).toHaveAttribute("colspan", "4");
    const fieldRow = page.locator('[data-testid="metric-table"] thead tr').nth(1);
    await expect(fieldRow.locator("th")).toHaveText([
      "Day",
      ...FIELDS[SALES].map((f) => f.label),
      ...FIELDS[ITEMS].map((f) => f.label),
    ]);
    const tiles = await tilesWhenLoaded(page, 10);
    const sumSales = (await apiData(api, SALES, "summary", range)).summary!;
    const sumItems = (await apiData(api, ITEMS, "summary", range)).summary!;
    const cogs = tiles.filter((t) => t.label === "COGS");
    expect(cogs.map((t) => t.caption), "each COGS tile names its metric").toEqual(["Sales", "Product sales"]);
    expect(cogs.map((t) => t.value)).toEqual([fmt("money", sumSales.cogs), fmt("money", sumItems.cogs)]);
    expect(tiles.every((t) => t.caption === "Sales" || t.caption === "Product sales"), "two metrics: every tile is captioned").toBe(true);
    const rows = await rowsWhenLoaded(page, 25);
    const keys = rows.map((r) => r.key);
    expectCellsEqual(
      rows,
      [SALES, ITEMS],
      {
        [SALES]: (await apiData(api, SALES, "daily", range, keys)).items!,
        [ITEMS]: (await apiData(api, ITEMS, "daily", range, keys)).items!,
      },
      "Sales + Product sales by day",
    );
  });

  test("3. a group change drops the metric it cannot read, says so, and the picker greys it with the reason", async ({ page }) => {
    await useWarehouse(page);
    await openReport(page);
    await addMetric(page, "Stock", READY);
    await expect(chip(page, READY)).toBeVisible();
    expect(params(page).m).toBe(`${SALES},${READY}`);
    await expect(page.locator('[data-testid="metric-table"] thead tr').first().locator("th")).toHaveText(["", "Sales", "Ready stock"]);

    await pickRows(page, "Customer");
    await expect(chip(page, READY)).toHaveCount(0);
    await expect(chip(page, SALES)).toBeVisible();
    await expect(page.getByText("Removed Ready stock", { exact: true })).toBeVisible();
    await expect(page.getByText("It can't be split into customers.", { exact: true })).toBeVisible();
    await expect.poll(() => params(page)).toEqual({ g: "customer", m: SALES, r: "30d" });
    await expect(rowsCombo(page)).toHaveText("Customer");

    // Re-open the picker: Ready stock is listed, greyed, with the reason, and cannot be ticked.
    await page.getByTestId("analytics-add-metric").click();
    const menu = page.getByTestId("analytics-metric-menu");
    await menu.getByRole("button", { name: "Stock", exact: true }).click();
    const row = menu.getByTestId(`analytics-metric-${READY.replaceAll("/", "-")}`);
    await expect(row).toContainText("Ready stock");
    await expect(row).toContainText("Can't be split into customers");
    await expect(row).toHaveAttribute("data-disabled", "");
    await expect(menu.getByRole("checkbox", { name: /Ready stock/ })).toBeDisabled();
    await row.click({ force: true });
    await expect(menu.getByRole("checkbox", { name: /Ready stock/ })).not.toBeChecked();
    // Product sales cannot be read by customer either; Sales can, and is the ticked one.
    await menu.getByRole("button", { name: "Sales", exact: true }).click();
    await expect(menu.getByRole("checkbox", { name: /^Sales$/ })).toBeChecked();
    await expect(menu.getByRole("checkbox", { name: /Product sales/ })).toBeDisabled();
    await menu.getByRole("button", { name: "Done", exact: true }).click();
    await expect(chip(page, READY)).toHaveCount(0);
    expect(params(page)).toEqual({ g: "customer", m: SALES, r: "30d" });
  });

  test("4. adding a metric clears the filters it cannot use and says so; the filter bar shows only what every metric shares", async ({
    page,
    request,
  }) => {
    const api = await ownerApi(request);
    const M = man();
    const range = [dateF(FROM_30(), TO())];
    await useWarehouse(page);
    await openReport(page);
    const filters = page.getByTestId("analytics-filters");
    const visibleCombos = filters.getByRole("combobox").filter({ visible: true });

    // Sales shares date + cashier + customer: one combobox each, named.
    await expect(filters.getByRole("combobox", { name: "Customer", exact: true })).toBeVisible();
    // The Cashier filter carries its OWN name (Selects HARD RULE, t_c83832ac finding 2): "Cashier", from aria-label,
    // never the placeholder ("All cashiers") — before and after a cashier is picked.
    const cashierCombo = filters.getByRole("combobox", { name: "Cashier", exact: true });
    await expect(cashierCombo, "the cashier filter is named Cashier").toBeVisible();
    await expect(cashierCombo).toHaveAttribute("aria-label", "Cashier");
    await expect(visibleCombos).toHaveCount(2);
    await expect(filters.getByRole("combobox", { name: /All cashiers/ })).toHaveCount(0);
    await cashierCombo.click();
    await cashierCombo.fill(M.cashiers.C1.name);
    await page.getByRole("option", { name: M.cashiers.C1.name }).click();
    await expect.poll(() => params(page).user).toBe(M.cashiers.C1.id);
    await expect.poll(() => cashierCombo.inputValue(), { message: "the picked cashier shows in the box" }).toContain(M.cashiers.C1.name);
    await expect(cashierCombo, "still named Cashier with a cashier picked").toBeVisible();
    await expect(filters.getByRole("combobox", { name: /All cashiers|SR Cashier/ }), "its name is not the placeholder nor the person").toHaveCount(0);
    const c1Sum = (await apiData(api, SALES, "summary", [...range, { userFilter: { userId: M.cashiers.C1.id } }])).summary!;
    await expect.poll(async () => (await readTiles(page)).find((t) => t.label === "Revenue")?.value).toBe(fmt("money", c1Sum.revenue));
    await cashierCombo.press("Escape");
    // Back to the bare default (a pasted link, so the remembered cashier filter is not reopened).
    await openReport(page, `?g=daily&m=${SALES}&r=30d`);
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
    await expect(filters.getByRole("combobox", { name: "Cashier", exact: true }), "named Cashier when empty again").toBeVisible();
    await expect(visibleCombos).toHaveCount(2);

    // A Customer filter narrows the numbers.
    const customer = filters.getByRole("combobox", { name: "Customer", exact: true });
    await customer.click();
    await customer.fill(M.customers.K1.name);
    await page.getByRole("option", { name: M.customers.K1.name }).click();
    await expect.poll(() => params(page).customer).toBe(M.customers.K1.id);
    const k1Sum = (await apiData(api, SALES, "summary", [...range, { customerFilter: { customerId: M.customers.K1.id } }])).summary!;
    await expect.poll(async () => (await readTiles(page)).find((t) => t.label === "Revenue")?.value).toBe(fmt("money", k1Sum.revenue));

    // Ready stock cannot be narrowed by customer: adding it clears the filter, and says so.
    await addMetric(page, "Stock", READY);
    await expect(page.getByText("Cleared the Customer filter", { exact: true })).toBeVisible();
    await expect(page.getByText("Ready stock can't be narrowed by it.", { exact: true })).toBeVisible();
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: `${SALES},${READY}`, r: "30d" });
    await expect(visibleCombos).toHaveCount(0);
    await expect(filters.getByRole("button", { name: "Last 30 days" })).toBeVisible();
    const all = (await apiData(api, SALES, "summary", range)).summary!;
    await expect.poll(async () => (await readTiles(page)).find((t) => t.label === "Revenue")?.value).toBe(fmt("money", all.revenue));

    // Product sales + Ready stock by product share the date and the product.
    await pickRows(page, "Product");
    await expect(page.getByText("Removed Sales", { exact: true })).toBeVisible();
    await expect(page.getByText("It can't be split into products.", { exact: true })).toBeVisible();
    await addMetric(page, "Sales", ITEMS);
    await expect.poll(() => params(page)).toEqual({ g: "product", m: `${READY},${ITEMS}`, r: "30d" });
    await expect(visibleCombos).toHaveCount(1);
    await expect(filters.getByRole("combobox", { name: "Product", exact: true })).toBeVisible();

    // The product filter narrows both metrics to that product.
    const p01 = M.products.P01;
    const product = filters.getByRole("combobox", { name: "Product", exact: true });
    await product.click();
    await product.fill(p01.name);
    await page.getByRole("option", { name: p01.name }).click();
    await expect.poll(() => params(page).product).toBe(p01.id);
    const rows = await rowsWhenLoaded(page, 1);
    expect(rows.map((r) => r.label)).toEqual([p01.name]);
  });

  test("5. sort: a can_sort header sorts desc then asc; rows line and leading tile follow; changes go to page 0; paging and sorting never refetch the headline", async ({
    page,
    request,
  }) => {
    const api = await ownerApi(request);
    const M = man();
    const range = [dateF(FROM_30(), TO())];
    await useWarehouse(page);
    const calls = recordCalls(page);
    await openReport(page);
    await rowsWhenLoaded(page, 25);
    await tilesWhenLoaded(page, 6);
    expect(summaryCalls(calls, SALE_SVC), "one SUMMARY for the opening report").toBe(1);
    expect(summaryCalls(calls, STOCK_SVC)).toBe(0);

    await nextBtn(page).click();
    await rowsWhenLoaded(page, 5);
    expect(params(page).p).toBe("1");

    // A new column: largest first, back to page 0.
    const discount = page.getByRole("columnheader", { name: "Discount" });
    await discount.click();
    await expect(discount).toHaveAttribute("aria-sort", "descending");
    await expect(discount.locator("svg")).toHaveCount(1);
    await expect(page.getByRole("columnheader", { name: "Day" })).toHaveAttribute("aria-sort", "none");
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: SALES, r: "30d", s: `${SALES}:discount:desc` });
    await expect(page.getByTestId("analytics-rows-line")).toHaveText(
      "Rows are the days with Sales in the range, by Discount, largest first.",
    );
    const desc = await apiSearch(api, SALES, "daily", "discount", "desc", range);
    const rDesc = await rowsWhenLoaded(page, desc.keys.length);
    expect(rDesc.map((r) => r.key), "rows = MetricSearch by discount, desc").toEqual(desc.keys);
    expect(rDesc.length, "only the days with a sale").toBe(new Set(M.sales.map((s) => s.day)).size);
    await expect(showing(page)).toHaveText(`Showing 1–${desc.keys.length}`);
    const lead = await readTiles(page);
    expect(lead[0].label, "the sorted field's tile leads").toBe("Discount");
    expect(lead.map((t) => t.label).slice(1)).toEqual(["Revenue", "COGS", "Profit", "Sales", "Service fee"]);

    // The same column again: smallest first.
    await discount.click();
    await expect(discount).toHaveAttribute("aria-sort", "ascending");
    await expect.poll(() => params(page).s).toBe(`${SALES}:discount:asc`);
    await expect(page.getByTestId("analytics-rows-line")).toHaveText(
      "Rows are the days with Sales in the range, by Discount, smallest first.",
    );
    const asc = await apiSearch(api, SALES, "daily", "discount", "asc", range);
    await expect.poll(async () => (await readRows(page)).map((r) => r.key)).toEqual(asc.keys);
    expect(summaryCalls(calls, SALE_SVC), "paging and sorting never refetch the headline").toBe(1);

    // Back to the period, then: a filter change and a group change each go back to page 0.
    await page.getByRole("columnheader", { name: "Day" }).click();
    await expect.poll(() => params(page).s).toBe("key:desc");
    await rowsWhenLoaded(page, 25);
    await nextBtn(page).click();
    await expect.poll(() => params(page).p).toBe("1");
    await pickRows(page, "Week");
    await expect.poll(() => params(page).p).toBeUndefined();
    await expect(showing(page)).toHaveText(/^Showing 1–\d+$/);
    expect(summaryCalls(calls, SALE_SVC), "a group change keeps the headline's metrics and filters: no refetch").toBe(1);

    await pickRows(page, "Day");
    await rowsWhenLoaded(page, 25);
    await nextBtn(page).click();
    await expect.poll(() => params(page).p).toBe("1");
    const cashier = page.getByTestId("analytics-filters").getByRole("combobox").filter({ visible: true }).first();
    await cashier.click();
    await cashier.fill(M.cashiers.C1.name);
    await page.getByRole("option", { name: M.cashiers.C1.name }).click();
    await expect.poll(() => params(page).user).toBe(M.cashiers.C1.id);
    expect(params(page).p, "a filter change goes back to page 0").toBeUndefined();
    await expect.poll(() => summaryCalls(calls, SALE_SVC), { message: "a new filter set: one more SUMMARY" }).toBe(2);

    // A second service's metric: one SUMMARY on each service for the new set, no more.
    await page.getByTestId("analytics-filters").getByRole("combobox").filter({ visible: true }).first().press("Escape");
    await addMetric(page, "Stock", READY);
    await tilesWhenLoaded(page, 11);
    await page.waitForLoadState("networkidle");
    expect(summaryCalls(calls, SALE_SVC)).toBe(3);
    expect(summaryCalls(calls, STOCK_SVC)).toBe(1);
  });

  test("6. the report lives in the URL; bare /analytics reopens this user's last report on this device; Reset forgets it", async ({
    page,
    request,
  }) => {
    const M = man();
    const key = `justmart_analytics_report_v1:${M.ownerId}`;
    await useWarehouse(page);
    await openReport(page);
    expect(await page.evaluate((k) => localStorage.getItem(k), key), "nothing remembered yet").toBeNull();
    await expect(page.getByRole("button", { name: "Reset to default" })).toHaveCount(0);

    // Build a report: Product sales by product, last 7 days, by units sold.
    await pickRows(page, "Product");
    await addMetric(page, "Sales", ITEMS);
    await page.getByTestId("analytics-filters").getByRole("button", { name: "Last 30 days" }).click();
    // Two changes with NO wait between them (t_c83832ac note 1, fixed in t_8ea2daa1): the column click lands while the
    // range change is still rendering in its navigation transition, so it must build on the new range, not write the
    // report on screen (30 days) back over it. The CPU is slowed for the two clicks to hold that window open.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
    await page.getByRole("columnheader", { name: "Units sold" }).click();
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.detach();
    const want = { g: "product", m: ITEMS, r: "7d", s: `${ITEMS}:qty_sold:desc` };
    await expect.poll(() => params(page)).toEqual(want);
    await expect(page.getByTestId("analytics-filters").getByRole("button", { name: "Last 7 days" })).toBeVisible();
    // The rows of the built report: the backend's ranking of the last 7 days by units sold (s3, s4, s5 sold P03, P01,
    // P02), once the table holds them (a sort change refetches, so wait for the order, not a row count).
    const ranked = await apiSearch(await ownerApi(request), ITEMS, "product", "qty_sold", "desc", [dateF(dayN(-6), TO())]);
    expect(ranked.keys).toHaveLength(3);
    await expect.poll(async () => (await readRows(page)).map((r) => r.key)).toEqual(ranked.keys);
    const built = await rowsWhenLoaded(page, 3);
    expect(built.map((r) => r.key)).toEqual(ranked.keys);
    const url = page.url();
    expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBe(new URL(url).searchParams.toString());

    // A reload restores it.
    await page.reload();
    await expect(rowsCombo(page)).toHaveText("Product");
    await expect(chip(page, ITEMS)).toBeVisible();
    await expect(chip(page, SALES)).toHaveCount(0);
    await expect(page.getByTestId("analytics-filters").getByRole("button", { name: "Last 7 days" })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "Units sold" })).toHaveAttribute("aria-sort", "descending");
    expect(await rowsWhenLoaded(page, 3)).toEqual(built);

    // A pasted link opens it in another tab.
    const tab = await page.context().newPage();
    await tab.goto(url);
    await expect(tab.getByTestId("analytics-shape")).toBeVisible();
    expect(params(tab)).toEqual(want);
    expect(await rowsWhenLoaded(tab, 3)).toEqual(built);
    // The menu's bare entry opens the remembered report (page 0) and writes it into the address bar.
    await tab.goto("/analytics");
    await expect.poll(() => params(tab)).toEqual(want);
    expect(await rowsWhenLoaded(tab, 3)).toEqual(built);
    await tab.close();

    // Another user on the same device does not get it: the Admin's bare /analytics opens the default.
    const own = await page.evaluate(() => ({
      a: localStorage.getItem("justmart_access_token") ?? "",
      r: localStorage.getItem("justmart_refresh_token") ?? "",
    }));
    const admin = await loginTokens(request, M.admin.email);
    await page.evaluate(
      (t) => {
        localStorage.setItem("justmart_access_token", t.access);
        localStorage.setItem("justmart_refresh_token", t.refresh);
      },
      admin,
    );
    await openReport(page);
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
    await expect(page.getByRole("button", { name: "Reset to default" })).toHaveCount(0);
    // ... and the owner, back on the same device, still gets theirs.
    await page.evaluate(
      (t) => {
        localStorage.setItem("justmart_access_token", t.a);
        localStorage.setItem("justmart_refresh_token", t.r);
      },
      own,
    );
    await openReport(page);
    await expect.poll(() => params(page)).toEqual(want);

    // Reset to default forgets it and reopens Sales by day.
    await page.getByRole("button", { name: "Reset to default" }).click();
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
    await rowsWhenLoaded(page, 25);
    expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
    await expect(page.getByRole("button", { name: "Reset to default" })).toHaveCount(0);
    await openReport(page);
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
  });

  test("6b. two quick changes with no wait between them keep both (range then sort, group then sort, filter then Graph tab) at CPU ×1, ×4 and ×6", async ({
    page,
    request,
  }) => {
    test.setTimeout(360_000);
    const M = man();
    const api = await ownerApi(request);
    const range30 = [dateF(FROM_30(), TO())];
    const ranked7 = (await apiSearch(api, ITEMS, "product", "qty_sold", "desc", [dateF(dayN(-6), TO())])).keys;
    const weeksByDiscount = (await apiSearch(api, SALES, "weekly", "discount", "desc", range30)).keys;
    const c1Revenue = (await apiData(api, SALES, "summary", [...range30, { userFilter: { userId: M.cashiers.C1.id } }])).summary!.revenue;
    await useWarehouse(page);
    const filters = page.getByTestId("analytics-filters");
    const cdp = await page.context().newCDPSession(page);
    const throttle = (rate: number) => cdp.send("Emulation.setCPUThrottlingRate", { rate });

    type Combo = {
      name: string;
      open: string;
      /** Everything up to the moment before the two changes (opening popovers, typing a search). */
      prepare: () => Promise<void>;
      /** The two changes, back to back. */
      first: () => Promise<void>;
      second: () => Promise<void>;
      want: Record<string, string>;
      onScreen: () => Promise<void>;
    };
    const combos: Combo[] = [
      {
        name: "range then sort",
        open: `?g=product&m=${ITEMS}&r=30d`,
        prepare: async () => {
          await filters.getByRole("button", { name: "Last 30 days" }).click();
          await expect(page.getByRole("button", { name: "Last 7 days", exact: true })).toBeVisible();
        },
        first: () => page.getByRole("button", { name: "Last 7 days", exact: true }).click(),
        second: () => page.getByRole("columnheader", { name: "Units sold" }).click(),
        want: { g: "product", m: ITEMS, r: "7d", s: `${ITEMS}:qty_sold:desc` },
        onScreen: async () => {
          await expect(filters.getByRole("button", { name: "Last 7 days" })).toBeVisible();
          await expect(page.getByRole("columnheader", { name: "Units sold" })).toHaveAttribute("aria-sort", "descending");
          await expect.poll(async () => (await readRows(page)).map((r) => r.key)).toEqual(ranked7);
        },
      },
      {
        name: "group then sort",
        open: `?g=daily&m=${SALES}&r=30d`,
        prepare: async () => {
          await rowsCombo(page).click();
          await expect(page.getByRole("option", { name: "Week", exact: true })).toBeVisible();
        },
        first: () => page.getByRole("option", { name: "Week", exact: true }).click(),
        second: () => page.getByRole("columnheader", { name: "Discount" }).click(),
        want: { g: "weekly", m: SALES, r: "30d", s: `${SALES}:discount:desc` },
        onScreen: async () => {
          await expect(rowsCombo(page)).toHaveText("Week");
          await expect(page.getByRole("columnheader", { name: "Discount" })).toHaveAttribute("aria-sort", "descending");
          await expect.poll(async () => (await readRows(page)).map((r) => r.key)).toEqual(weeksByDiscount);
        },
      },
      {
        name: "filter then Graph tab",
        open: `?g=daily&m=${SALES}&r=30d`,
        prepare: async () => {
          // The first combobox of the filter bar (its name is test 4's business, so this pair runs on a build without it).
          const cashier = filters.getByRole("combobox").filter({ visible: true }).first();
          await cashier.click();
          await cashier.fill(M.cashiers.C1.name);
          await expect(page.getByRole("option", { name: M.cashiers.C1.name })).toBeVisible();
        },
        first: () => page.getByRole("option", { name: M.cashiers.C1.name }).click(),
        second: () => page.getByRole("tab", { name: "Graph" }).click(),
        want: { g: "daily", m: SALES, r: "30d", user: M.cashiers.C1.id, v: "graph" },
        onScreen: async () => {
          await expect(page.getByRole("tab", { name: "Graph" })).toHaveAttribute("aria-selected", "true");
          await expect(page.getByTestId("analytics-graphs")).toBeVisible();
          await expect
            .poll(() => filters.getByRole("combobox").filter({ visible: true }).first().inputValue())
            .toContain(M.cashiers.C1.name);
          await expect.poll(async () => (await readTiles(page)).find((t) => t.label === "Revenue")?.value).toBe(fmt("money", c1Revenue));
        },
      },
    ];

    const failures: string[] = [];
    const log: string[] = [];
    for (const rate of [1, 4, 6]) {
      for (const c of combos) {
        const what = `${c.name} at CPU ×${rate}`;
        try {
          await openReport(page, c.open);
          await rowsWhenLoaded(page, 25);
          await c.prepare();
          await throttle(rate);
          try {
            await c.first();
            await c.second();
          } finally {
            await throttle(1);
          }
          await expect.poll(() => params(page), { message: `${what}: the URL holds both changes`, timeout: 10_000 }).toEqual(c.want);
          await c.onScreen();
          // Nothing wrote an older report back once the screen settled.
          await page.waitForTimeout(500);
          expect(params(page), `${what}: the URL still holds both changes`).toEqual(c.want);
          log.push(`${what}: ok`);
        } catch (e) {
          const first = String((e as Error).message ?? e).split("\n").filter((l) => l.trim()).slice(0, 4).join(" | ");
          failures.push(`${what}: ${first} | url ${JSON.stringify(params(page))}`);
          log.push(`${what}: FAILED`);
        }
      }
    }
    await cdp.detach();
    const quick = [...log, "", ...failures].join("\n");
    fs.writeFileSync(test.info().outputPath("quick-changes.txt"), quick);
    await test.info().attach("quick-changes.txt", { body: quick, contentType: "text/plain" });
    expect(failures, "every pair of quick changes keeps both").toEqual([]);
  });

  test("7. graph: a Day table draws line charts oldest first, one per stat type, 4 series at most; a Product table draws bars in the table's order; ticks 12px, not clipped", async ({
    page,
  }) => {
    await useWarehouse(page);
    await openReport(page);
    await rowsWhenLoaded(page, 25);
    await page.getByRole("tab", { name: "Graph" }).click();
    await expect.poll(() => params(page).v).toBe("graph");
    const graphs = page.getByTestId("analytics-graphs");
    await expect(graphs).toBeVisible();
    const cards = graphs.locator(":scope > div");
    await expect(cards).toHaveCount(3);
    await expect(cards.locator(":scope > div p").first()).toBeVisible();
    const titles = await cards.evaluateAll((els) => els.map((el) => el.querySelector("p")?.textContent ?? ""));
    expect(titles).toEqual(["Money (1/2)", "Discount", "Sales"]);

    // Money (1/2): four lines (TrendChart draws 2+ series as unfilled areas), revenue first and blue.
    const money = cards.nth(0);
    await expect(money.locator(".recharts-area")).toHaveCount(4);
    await expect(money.locator(".recharts-legend-item-text")).toHaveText(["Revenue", "COGS", "Profit", "Service fee"]);
    const fills = await money.locator(".recharts-area path.recharts-area-area").evaluateAll((els) => els.map((e) => e.getAttribute("fill")));
    expect(fills, "lines, not filled areas").toEqual(["none", "none", "none", "none"]);
    await expect(money.locator(".recharts-area path.recharts-area-curve").first()).toHaveAttribute("stroke", "var(--chakra-colors-blue-600)");
    // The two lone series are one filled area each, named by the series.
    for (const i of [1, 2]) {
      await expect(cards.nth(i).locator(".recharts-area")).toHaveCount(1);
      await expect(cards.nth(i).locator(".recharts-area path.recharts-area-area")).toHaveAttribute("fill", /^url\(#/);
      await expect(cards.nth(i).locator(".recharts-legend-item-text")).toHaveCount(0);
    }

    // The x axis runs oldest → newest, ending on today (the page holds today back to S-24).
    const xTicks = await money.locator(".recharts-xAxis .recharts-cartesian-axis-tick-value").allTextContents();
    expect(xTicks.length).toBeGreaterThan(2);
    const asDates = xTicks.map((t) => new Date(t).getTime());
    expect([...asDates].sort((a, b) => a - b), `x ticks ascending: ${xTicks.join(" | ")}`).toEqual(asDates);
    expect(xTicks[xTicks.length - 1]).toBe(dayLabel(dayN(0)));

    await expectTicksReadable(page, graphs, "Day graph");
    await page.waitForTimeout(1_600); // let the lines finish drawing in (Recharts animates them) for the evidence shot
    await money.screenshot({ path: test.info().outputPath("day-money-chart.png") });

    // A Product table: horizontal bars, top to bottom in the table's order.
    await openReport(page, `?g=product&m=${ITEMS}&r=30d`);
    const tableOrder = (await rowsWhenLoaded(page, 25)).map((r) => r.label);
    await page.getByRole("tab", { name: "Graph" }).click();
    await expect(graphs).toBeVisible();
    await expect(cards).toHaveCount(2);
    expect(await cards.evaluateAll((els) => els.map((el) => el.querySelector("p")?.textContent ?? ""))).toEqual([
      "Money",
      "Units sold",
    ]);
    await expect(graphs.locator(".recharts-area"), "a Product table draws no line charts").toHaveCount(0);
    await expect(cards.nth(0).locator(".recharts-bar")).toHaveCount(3);
    const names = await cards.nth(0).locator(".recharts-yAxis .recharts-cartesian-axis-tick text title").allTextContents();
    expect(names, "bars in the table's order").toEqual(tableOrder);
    const names2 = await cards.nth(1).locator(".recharts-yAxis .recharts-cartesian-axis-tick text title").allTextContents();
    expect(names2, "Units sold: bars in the table's order too").toEqual(tableOrder);
    await cards.nth(0).screenshot({ path: test.info().outputPath("product-money-chart.png") });
    await cards.nth(1).screenshot({ path: test.info().outputPath("product-units-chart.png") });
    await expectTicksReadable(page, graphs, "Product graph (bar charts)");
    // Each name (t_c83832ac finding 1): its <title> is the whole name; the printed text is the whole name or its longest
    // prefix + "…" that fits left of the tick, starting inside the chart.
    await expectCategoryTicksFit(cards.nth(0), tableOrder, "Money bar chart");
    await expectCategoryTicksFit(cards.nth(1), tableOrder, "Units sold bar chart");

    // The tick fix reaches the other charts too: the Dashboard's trend and the Graph tab of the report an old
    // /analytics/daily link opens now (Sales + Ready stock by day).
    await page.goto("/");
    await expect(page.locator(".recharts-cartesian-axis-tick-value").first()).toBeVisible();
    await expectTicksReadable(page, page.locator("main"), "Dashboard trend");
    await page.goto("/analytics/daily");
    await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.get("g") === "daily");
    await page.getByRole("tab", { name: "Graph" }).click();
    await expect(page.locator(".recharts-cartesian-axis-tick-value").first()).toBeVisible();
    await expectTicksReadable(page, page.locator("main"), "/analytics/daily → the Daily report's Graph");
  });

  test("8. a range over 366 days says so and asks nothing; 366 days is read", async ({ page }) => {
    await useWarehouse(page);
    const calls = recordCalls(page);
    await openReport(page, `?g=daily&m=${SALES}&r=2024-01-01..2025-12-31`);
    await expect(page.getByTestId("analytics-range-too-long")).toHaveText(
      "The range covers 731 days; a report reads at most 366. Pick a shorter range.",
    );
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1_000);
    expect(calls, "no MetricSearch / MetricData sent").toEqual([]);
    await expect(page.getByTestId("analytics-headline")).toHaveCount(0);
    await expect(page.getByTestId("metric-table")).toHaveCount(0);

    // The longest allowed range (a leap year, 366 days) is asked and drawn.
    await openReport(page, `?g=daily&m=${SALES}&r=2024-01-01..2024-12-31`);
    await expect(page.getByTestId("analytics-range-too-long")).toHaveCount(0);
    await rowsWhenLoaded(page, 25);
    expect(calls.length).toBeGreaterThan(0);
    const keys = (await readRows(page)).map((r) => r.key);
    expect(keys[0]).toBe("2024-12-31");
  });

  test("9. phone (390px): no sideways scroll; rows are blocks; the sort is a select; Load more while another page follows", async ({
    browser,
    request,
  }) => {
    const api = await ownerApi(request);
    const info = test.info();
    const ctx = await browser.newContext({
      baseURL: info.project.use.baseURL,
      storageState: info.project.use.storageState as string,
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await ctx.newPage();
      const errors = watchConsole(page);
      await useWarehouse(page);
      await openReport(page);
      const blocks = page.locator('[data-testid="metric-table-blocks"] > [data-row-key]');
      await expect(blocks).toHaveCount(25);
      await expect(page.getByTestId("metric-table")).toBeHidden();
      await expectNoSidewaysScroll(page);

      // A block: the row's name, then one line per figure.
      await expect.poll(async () => norm((await blocks.first().innerText()))).toContain(dayLabel(dayN(0)));
      const first = await blocks.first().evaluate((el) => [...el.children].map((c) => (c.textContent ?? "").replace(/\u00a0/g, " ")));
      expect(first[0]).toBe(dayLabel(dayN(0)));
      const lines = await blocks.first().locator(":scope > div > div").evaluateAll((els) =>
        els.map((el) => [...el.children].map((c) => (c.textContent ?? "").replace(/\u00a0/g, " ").trim())),
      );
      const today = (await apiData(api, SALES, "daily", [dateF(FROM_30(), TO())], [dayN(0)])).items![dayN(0)];
      expect(lines).toEqual(FIELDS[SALES].map((f) => [f.label, fmt(f.kind, today[f.name])]));

      // Load more while another page follows; then everything is on screen and it goes.
      const more = page.getByRole("button", { name: "Load more" });
      await expect(more).toBeVisible();
      await more.click();
      await expect(blocks).toHaveCount(30);
      await expect(more).toBeHidden();
      await expect(showing(page)).toHaveText("Showing 1–30");
      await expectNoSidewaysScroll(page);

      // The sort is a select in the filter bar.
      const sortBy = page.getByRole("combobox", { name: "Sort by" });
      await expect(sortBy).toBeVisible();
      await sortBy.click();
      await page.getByRole("option", { name: "Revenue · largest first" }).click();
      await expect.poll(() => params(page).s).toBe(`${SALES}:revenue:desc`);
      const ranked = await apiSearch(api, SALES, "daily", "revenue", "desc", [dateF(FROM_30(), TO())], 0, 50);
      await expect.poll(async () => blocks.evaluateAll((els) => els.map((e) => e.getAttribute("data-row-key")))).toEqual(ranked.keys);

      // Two metrics: each figure under its metric's heading; still no sideways scroll, nor on the graph.
      await openReport(page, `?g=daily&m=${SALES},${READY}&r=30d`);
      await expect(blocks).toHaveCount(25);
      const heads = await blocks.first().evaluate((el) =>
        [...el.children].slice(1).map((g) => (g.firstElementChild?.textContent ?? "").trim()),
      );
      expect(heads).toEqual(["Sales", "Ready stock"]);
      await expectNoSidewaysScroll(page);
      await page.getByRole("tab", { name: "Graph" }).click();
      await expect(page.getByTestId("analytics-graphs")).toBeVisible();
      await expectNoSidewaysScroll(page);
      expect(errors, "no console errors on the phone").toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test("10. roles: OWNER and Admin read it; CASHIER and APOTEKER don't see it and the RPCs refuse them", async ({
    browser,
    request,
  }) => {
    const M = man();
    const info = test.info();
    const baseURL = info.project.use.baseURL as string;
    const range = [dateF(FROM_30(), TO())];
    const ownerSum = (await apiData(await ownerApi(request), SALES, "summary", range)).summary!;

    const asUser = async (email: string) => {
      const t = await loginTokens(request, email);
      const ctx = await browser.newContext({ baseURL, storageState: storageFor(baseURL, t.access, t.refresh) });
      return { ctx, token: t.access };
    };

    // Admin (PHARMACIST): the menu entry and the same figures.
    const admin = await asUser(M.admin.email);
    try {
      const page = await admin.ctx.newPage();
      const errors = watchConsole(page);
      await page.goto("/");
      await page.getByRole("link", { name: "Analytics", exact: true }).click();
      await expect(page.getByTestId("analytics-shape")).toBeVisible();
      expect(params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
      const tiles = await tilesWhenLoaded(page, 6);
      expectTilesEqual(tiles, SALES, ownerSum, "Admin's headline");
      await rowsWhenLoaded(page, 25);
      expect(errors).toEqual([]);
    } finally {
      await admin.ctx.close();
    }

    for (const who of [M.cashiers.C1, M.apoteker]) {
      const u = await asUser(who.email);
      try {
        const page = await u.ctx.newPage();
        const calls = recordCalls(page);
        await page.goto("/");
        // The sidebar has rendered this role's menu (the breadcrumb also names Dashboard, so scope to the rail).
        const rail = page.getByRole("complementary");
        await expect(rail.getByRole("link", { name: "Dashboard" })).toBeVisible();
        // A till-only entry: the menu is this role's, not a not-yet-loaded one.
        await expect(rail.getByRole("link", { name: "My performance" })).toBeVisible();
        await expect(page.getByRole("link", { name: "Analytics", exact: true }), `${who.email}: no menu entry`).toHaveCount(0);
        await page.goto(`/analytics?g=daily&m=${SALES}&r=30d`);
        await expect(page.getByText("Access denied: requires a different role.")).toBeVisible();
        await expect(page.getByTestId("analytics-shape")).toHaveCount(0);
        await page.waitForLoadState("networkidle");
        expect(calls, `${who.email}: the page asks nothing`).toEqual([]);
      } finally {
        await u.ctx.close();
      }
      // The services refuse the role (unchanged policy).
      for (const [svc, body] of [
        [`${SALE_SVC}/MetricData`, { groupBy: "GROUP_TYPE_SUMMARY", filters: range, metricIds: [SALES] }],
        [`${SALE_SVC}/MetricSearch`, { groupBy: "GROUP_TYPE_DAILY", filters: range, sort: { metricId: SALES, field: "revenue", sortType: "SORT_TYPE_DESC" }, page: { offset: 0, limit: 5 } }],
        [`${STOCK_SVC}/MetricData`, { groupBy: "GROUP_TYPE_SUMMARY", filters: range, metricIds: [READY] }],
        [`${STOCK_SVC}/MetricSearch`, { groupBy: "GROUP_TYPE_PRODUCT", filters: range, sort: { metricId: READY, field: "units", sortType: "SORT_TYPE_DESC" }, page: { offset: 0, limit: 5 } }],
      ] as const) {
        const r = await rpc(request, u.token, svc, body, M.warehouseId);
        expect(r.code, `${who.email} ${svc}`).toBe("permission_denied");
      }
    }
  });

  test("11. after the switch-over the old pages' links open the report asking their question (old columns, last 30 days); the five oldest open the Daily one", async ({ page }) => {
    await useWarehouse(page);
    const daily = { g: "daily", m: `${SALES},${READY}`, r: "30d" };
    const cases: Array<[string, Record<string, string>, number]> = [
      ["/analytics/daily", daily, 25],
      ["/analytics/product", { g: "product", m: `${ITEMS},${READY}`, r: "30d" }, 25],
      ["/analytics/user", { g: "user", m: SALES, r: "30d" }, 2],
      ...["sales", "margins", "operations", "profitability", "inventory"].map(
        (p) => [`/analytics/${p}`, daily, 25] as [string, Record<string, string>, number],
      ),
    ];
    for (const [path, q, rows] of cases) {
      await page.goto(path);
      await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
      expect(params(page), path).toEqual(q);
      await expect(page.getByTestId("analytics-shape")).toBeVisible();
      await rowsWhenLoaded(page, rows);
      // No outer Daily | Product | User strip any more.
      await expect(page.getByRole("tab", { name: "Daily", exact: true })).toHaveCount(0);
      await expect(page.getByRole("tab", { name: "User", exact: true })).toHaveCount(0);
    }
  });

  test("12. the toasts in Bahasa read without a count (one or two metrics dropped, one or two filters cleared); en unchanged; the cashier filter is named on /orders and on the report", async ({
    page,
  }) => {
    const M = man();
    await useWarehouse(page);
    type L = {
      rows: string;
      customer: string;
      stock: string;
      done: string;
      cashier: string;
      oneMetric: [string, string];
      twoMetrics: [string, string];
      oneFilter: [string, string];
      twoFilters: [string, string];
    };
    const en: L = {
      rows: "Rows",
      customer: "Customer",
      stock: "Stock",
      done: "Done",
      cashier: "Cashier",
      oneMetric: ["Removed Ready stock", "It can't be split into customers."],
      twoMetrics: ["Removed 2 metrics: Product sales, Ready stock", "They can't be split into customers."],
      oneFilter: ["Cleared the Customer filter", "Ready stock can't be narrowed by it."],
      twoFilters: ["Cleared 2 filters: Cashier, Customer", "Ready stock can't be narrowed by it."],
    };
    const id: L = {
      rows: "Baris",
      customer: "Pelanggan",
      stock: "Stok",
      done: "Selesai",
      cashier: "Kasir",
      oneMetric: ["Metrik dihapus: Stok siap", "Tidak bisa dirinci per pelanggan."],
      twoMetrics: ["Metrik dihapus: Penjualan produk, Stok siap", "Tidak bisa dirinci per pelanggan."],
      oneFilter: ["Filter dikosongkan: Pelanggan", "Stok siap tidak bisa disaring dengannya."],
      twoFilters: ["Filter dikosongkan: Kasir, Pelanggan", "Stok siap tidak bisa disaring dengannya."],
    };
    const toast = async (what: string, [title, reason]: [string, string]) => {
      await expect(page.getByText(title, { exact: true }), `${what}: toast title`).toBeVisible();
      await expect(page.getByText(reason, { exact: true }).first(), `${what}: toast reason`).toBeVisible();
    };
    const toCustomerRows = async (l: L) => {
      await page.getByRole("combobox", { name: l.rows, exact: true }).click();
      await page.getByRole("option", { name: l.customer, exact: true }).click();
    };
    const addReady = async (l: L) => {
      await page.getByTestId("analytics-add-metric").click();
      const menu = page.getByTestId("analytics-metric-menu");
      await expect(menu).toBeVisible();
      await menu.getByRole("button", { name: l.stock, exact: true }).click();
      await menu.getByTestId(`analytics-metric-${READY.replaceAll("/", "-")}`).click();
      await menu.getByRole("button", { name: l.done, exact: true }).click();
      await expect(menu).toBeHidden();
    };
    const K1 = M.customers.K1.id;
    const C1 = M.cashiers.C1.id;

    for (const [lang, l] of [["en", en], ["id", id]] as const) {
      if (lang === "id") await page.addInitScript(() => localStorage.setItem("justmart_lang", "id"));
      // One metric the group cannot read.
      await openReport(page, `?g=daily&m=${SALES},${READY}&r=30d`);
      await expect(page.getByRole("combobox", { name: l.rows, exact: true }), `${lang}: the page is in ${lang}`).toBeVisible();
      await toCustomerRows(l);
      await toast(`${lang} one metric`, l.oneMetric);
      await expect.poll(() => params(page)).toEqual({ g: "customer", m: SALES, r: "30d" });

      // Two metrics the group cannot read, named in the order they were chosen.
      await openReport(page, `?g=daily&m=${SALES},${ITEMS},${READY}&r=30d`);
      await toCustomerRows(l);
      await toast(`${lang} two metrics`, l.twoMetrics);
      await expect.poll(() => params(page)).toEqual({ g: "customer", m: SALES, r: "30d" });

      // One filter the new metric cannot use.
      await openReport(page, `?g=daily&m=${SALES}&r=30d&customer=${K1}`);
      await addReady(l);
      await toast(`${lang} one filter`, l.oneFilter);
      await expect.poll(() => params(page)).toEqual({ g: "daily", m: `${SALES},${READY}`, r: "30d" });

      // Two filters.
      await openReport(page, `?g=daily&m=${SALES}&r=30d&user=${C1}&customer=${K1}`);
      await addReady(l);
      await toast(`${lang} two filters`, l.twoFilters);
      await expect.poll(() => params(page)).toEqual({ g: "daily", m: `${SALES},${READY}`, r: "30d" });
      // No count leaked into Bahasa ("1 metrik dihapus", "{{count}}"), and no raw key.
      await expect(page.getByText(/\d+ (metrik|filter) dihapus|\d+ filter dikosongkan|\{\{|analytics\.report\.toast/)).toHaveCount(0);
    }

    // The cashier filter carries its own name on the other pages that use it (/orders, and the report's own Sales by
    // day — the old /analytics/daily and /analytics/product links now open reports whose metrics share no cashier
    // filter), in both languages: the language is the one the page was last opened in, so id first, then en again.
    for (const [lang, l] of [["id", id], ["en", en]] as const) {
      if (lang === "en") await page.addInitScript(() => localStorage.setItem("justmart_lang", "en"));
      for (const path of ["/orders", `/analytics?g=daily&m=${encodeURIComponent(SALES)}&r=30d`]) {
        await page.goto(path);
        await expect(page.getByRole("combobox", { name: l.cashier, exact: true }), `${lang}: ${path} cashier filter`).toBeVisible();
        await expect(page.getByRole("combobox", { name: /All cashiers|Semua kasir/ }), `${lang}: ${path} not named by its placeholder`).toHaveCount(0);
      }
    }
  });
});

// ---- shared checks -----------------------------------------------------------------------------------------------------

/** Console errors of a page made outside the `page` fixture (a context of its own). */
function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/React Router Future Flag|404 \(Not Found\)/.test(msg.text())) errors.push(msg.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function expectNoSidewaysScroll(page: Page) {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return {
      doc: document.documentElement.scrollWidth,
      vw: document.documentElement.clientWidth,
      main: main.scrollWidth,
      mainClient: main.clientWidth,
    };
  });
  expect(m.doc, `document scrollWidth ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.vw);
  expect(m.main, `<main> scrollWidth ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.mainClient);
}

/**
 * Every axis tick under root is 12px and lies inside its chart (no label clipped off the SVG's left or right). A text
 * box may overhang by under a pixel: Recharts fits the end tick to the edge, and the box includes the last glyph's side
 * bearing (seen: the last date tick 0.52px past the right edge, no ink cut).
 */
async function expectTicksReadable(page: Page, root: ReturnType<Page["locator"]>, where: string) {
  const ticks = await root.locator(".recharts-cartesian-axis-tick text").evaluateAll((els) =>
    els.map((el) => {
      const svg = el.closest("svg")!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return {
        // The printed text only (a bar chart's category tick carries the whole name as a <title>).
        text: [...el.childNodes].filter((n) => n.nodeName !== "title").map((n) => n.textContent ?? "").join(""),
        size: getComputedStyle(el).fontSize,
        left: Math.round((r.left - svg.left) * 10) / 10,
        right: Math.round((svg.right - r.right) * 10) / 10,
      };
    }),
  );
  expect(ticks.length, `${where}: axis ticks`).toBeGreaterThan(0);
  // One soft assertion per chart set, naming every offender, so the rest of the scenario still runs.
  const offenders = ticks
    .filter((t) => t.size !== "12px" || t.left < -1 || t.right < -1)
    .map((t) => `"${t.text}" ${t.size} left ${t.left}px right ${t.right}px`);
  expect.soft(offenders, `${where}: ticks not 12px, or cut off at the chart's edge`).toEqual([]);
}

/**
 * A bar chart's category ticks (the row names), against the rule of components/BarChart.tsx + lib/fitText.ts: the
 * tick's <title> is the WHOLE name (in the given order); the printed text is the whole name when it fits the room left
 * of the tick (tick x − 4px), else its LONGEST prefix (trailing spaces dropped) + "…" that fits; it starts inside the
 * SVG. "Longest" is checked by measuring the next longer cut in the same SVG and font: it must not fit (0.5px allowed
 * for canvas-vs-SVG measuring).
 */
async function expectCategoryTicksFit(card: ReturnType<Page["locator"]>, names: string[], where: string) {
  const ticks = await card.locator(".recharts-yAxis .recharts-cartesian-axis-tick text").evaluateAll((els) =>
    els.map((el) => {
      const text = el as SVGTextElement;
      const svg = text.closest("svg")!;
      const title = text.querySelector("title")?.textContent ?? "";
      const printed = [...text.childNodes].filter((n) => n.nodeName !== "title").map((n) => n.textContent ?? "").join("");
      const room = Number(text.getAttribute("x")) - 4;
      const probe = text.cloneNode(false) as SVGTextElement;
      probe.setAttribute("visibility", "hidden");
      svg.appendChild(probe);
      const measure = (s: string) => {
        probe.textContent = s;
        return probe.getComputedTextLength();
      };
      const chars = Array.from(title);
      const cut = (n: number) => chars.slice(0, n).join("").trimEnd() + "…";
      let next: string | null = null; // the next longer candidate fitText would have tried
      if (printed !== title && printed.endsWith("…")) {
        const p = Array.from(printed).length - 1;
        for (let k = p + 1; k < chars.length; k++) {
          if (cut(k) !== printed) {
            next = cut(k);
            break;
          }
        }
        next ??= title; // only the whole name is longer
      }
      const out = {
        title,
        printed,
        room: Math.round(room * 10) / 10,
        width: Math.round(measure(printed) * 10) / 10,
        next,
        nextWidth: next === null ? null : Math.round(measure(next) * 10) / 10,
        left: Math.round((text.getBoundingClientRect().left - svg.getBoundingClientRect().left) * 10) / 10,
      };
      probe.remove();
      return out;
    }),
  );
  expect(ticks.map((t) => t.title), `${where}: every tick's <title> is the whole name, in order`).toEqual(names);
  const bad: string[] = [];
  for (const t of ticks) {
    const whole = t.printed === t.title;
    const prefixCut = t.printed.endsWith("…") && t.printed.length > 1 && t.title.startsWith(t.printed.slice(0, -1));
    if (!whole && !prefixCut) bad.push(`"${t.printed}" is neither "${t.title}" nor a prefix of it + "…"`);
    if (t.left < 0) bad.push(`"${t.printed}" starts ${-t.left}px left of the chart`);
    if (t.width > t.room + 0.5) bad.push(`"${t.printed}" is ${t.width}px wide, room ${t.room}px`);
    if (!whole && t.nextWidth !== null && t.nextWidth <= t.room - 0.5)
      bad.push(`"${t.printed}" is cut short: "${t.next}" (${t.nextWidth}px) fits the ${t.room}px room`);
  }
  expect.soft(bad, `${where}: names cut to the room, inside the chart`).toEqual([]);
  // Evidence: how the names were cut (attached to the report, and a file in the test's output folder).
  const evidence = JSON.stringify(ticks, null, 2);
  fs.writeFileSync(test.info().outputPath(`${where.replace(/\W+/g, "-")}-ticks.json`), evidence);
  await test.info().attach(`${where} ticks.json`, { body: evidence, contentType: "application/json" });
}
