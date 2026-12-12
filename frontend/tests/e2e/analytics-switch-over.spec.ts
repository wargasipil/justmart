import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { APIRequestContext, Browser, Page, Request } from "@playwright/test";

import { expect, test } from "./_helpers";
import {
  ITEMS,
  SALE_ANALYTIC,
  SALES,
  addDays,
  addStock,
  call,
  createCustomer,
  createStockedProduct,
  createWarehouse,
  dayKey,
  login,
  marker,
  me,
  ownerToken,
  range,
  refund,
  rpc,
  type SaleRec,
  salesFigures,
  sell,
  summaryOf,
  today,
} from "./_saleReport";

// Tester spec for t_910f65e5 "Analytics switch-over": one test per acceptance scenario of the card, from the user's
// side against the real binary. Complements analytics.spec.ts (the developer's): this one adds the Bahasa run, the
// breadcrumb, the table rows, Back on all eight old paths, the fee-inclusive profit, the 7 trend points read off the
// chart, the refund, the non-owner dashboards and the raw-key sweep.
//
// Every figure is read in a warehouse the test creates, so it is exact whatever else the database holds.

const READY = "metrics/stock/ready";
const STOCK_ANALYTIC = "inventory_iface.v1.StockAnalyticService";
const PASSWORD = "Test1234!";

type Lang = "en" | "id";
const L = {
  en: { breadcrumb: "Analytics", tabs: ["Table", "Graph"], oldTabs: ["Daily", "Product", "User"], revenue: "Revenue" },
  id: { breadcrumb: "Analitik", tabs: ["Tabel", "Grafik"], oldTabs: ["Harian", "Produk", "Pengguna"], revenue: "Pendapatan" },
} as const;

/** Each old page → the report it opens now (the old page's columns over its old 30-day range). */
const OLD = [
  { path: "/analytics/daily", g: "daily", m: [SALES, READY] },
  { path: "/analytics/product", g: "product", m: [ITEMS, READY] },
  { path: "/analytics/user", g: "user", m: [SALES] },
] as const;
const ALIASES = ["sales", "margins", "operations", "profitability", "inventory"].map((p) => `/analytics/${p}`);
const DAILY_Q = { g: "daily", m: `${SALES},${READY}`, r: "30d" };

const SPEC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EN_TOP_KEYS = Object.keys(
  JSON.parse(fs.readFileSync(path.resolve(SPEC_DIR, "../../src/locales/en.json"), "utf8")) as Record<string, unknown>,
);

const params = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());
const chip = (page: Page, metric: string) => page.getByTestId(`analytics-chip-${metric.replaceAll("/", "-")}`);
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const figure = (s: string) => Number(norm(s).replace(/[^\d-]/g, "") || "NaN");
const money = (lang: Lang, v: number) =>
  norm(new Intl.NumberFormat(lang, { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v));

async function useLang(page: Page, lang: Lang) {
  await page.addInitScript((l) => localStorage.setItem("justmart_lang", l), lang);
}
async function useWarehouse(page: Page, wh: string) {
  await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), wh);
}

/** The text of the TopBar's crumb trail (separators are icons, so only the crumbs' names). */
async function breadcrumbText(page: Page): Promise<string> {
  const nav = page.getByRole("navigation", { name: /breadcrumb/i });
  await expect(nav).toBeVisible();
  return norm(await nav.innerText());
}

/** Key-shaped text whose first segment is a top-level locale namespace (analytics.menu.daily, dashboard.tile.x …). */
async function rawKeys(page: Page): Promise<string[]> {
  const text = await page.evaluate(() => {
    const attrs = [...document.querySelectorAll("[title],[aria-label],[placeholder]")].map((e) =>
      ["title", "aria-label", "placeholder"].map((a) => e.getAttribute(a) ?? "").join(" "),
    );
    return [document.title, document.body.innerText, ...attrs].join("\n");
  });
  const found = text.match(/\b[a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9_]+)+\b/g) ?? [];
  return [...new Set(found.filter((k) => EN_TOP_KEYS.includes(k.split(".")[0])))];
}

/** Every analytic RPC (old AnalyticsService, SaleAnalyticService, StockAnalyticService) the page sends. */
function recordAnalytics(page: Page) {
  const calls: Array<{ proc: string; body: Record<string, unknown>; wh: string }> = [];
  page.on("request", (req: Request) => {
    const m = req.url().match(/\/api\/([\w.]+Analytics?Service\/\w+)$/);
    if (m) {
      calls.push({ proc: m[1], body: (req.postDataJSON() ?? {}) as Record<string, unknown>, wh: req.headers()["x-warehouse-id"] ?? "" });
    }
  });
  return calls;
}

/** Dashboard tiles in DOM order: label (dt), value (dd), link. */
async function tiles(page: Page): Promise<Array<{ label: string; value: string; href: string }>> {
  return page.locator("main a:has(dt)").evaluateAll((els) =>
    els.map((a) => ({
      label: (a.querySelector("dt")?.textContent ?? "").trim(),
      value: (a.querySelector("dd")?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").trim(),
      href: a.getAttribute("href") ?? "",
    })),
  );
}
const tileValue = async (page: Page, label: string) => (await tiles(page)).find((t) => t.label === label)?.value ?? "";

/**
 * The OWNER's five sales tiles (t_9bfac86a, the owner's decision 4 of 2026-12-11): today's headline of the Sales and
 * Product sales metrics, a refund on its own day on every tile alike. Avg basket = revenue / sales, 0 when sales <= 0.
 */
type TodayFigures = { revenue: number; profit: number; sales: number; items: number };
const SALES_LINK = "/analytics?g=daily&m=metrics%2Fsales&r=30d";
function ownerSalesTiles(t: TodayFigures): Array<{ label: string; value: string; href: string }> {
  return [
    { label: "Revenue today", value: money("en", t.revenue), href: "/orders" },
    { label: "Profit today", value: money("en", t.profit), href: SALES_LINK },
    { label: "Sales today", value: String(t.sales), href: "/orders" },
    { label: "Items sold today", value: String(t.items), href: "/orders" },
    { label: "Avg basket", value: money("en", t.sales > 0 ? Math.round(t.revenue / t.sales) : 0), href: "/orders" },
  ];
}
const salesTilesOf = async (page: Page) => (await tiles(page)).slice(0, 5);
const unitsOf = (s: SaleRec) => s.lines.reduce((a, l) => a + l.qty, 0);

/** today-6 .. today, oldest first. */
const lastWeek = () => Array.from({ length: 7 }, (_, i) => dayKey(addDays(today(), i - 6)));

/**
 * The 7-day trend read off the chart: hover each of the n evenly spaced points (a category axis puts the first on the
 * axis' left end and the last on its right end) and read the tooltip (day, series name, value). The point under the
 * mouse must be the expected day, so a stale tooltip can't be read as the next point.
 */
async function readTrend(page: Page, days: string[]): Promise<Array<{ day: string; series: string; value: number }>> {
  const n = days.length;
  // The x axis' own line spans the plot (a horizontal <line> has a zero-height box, so read its client rect).
  const axis = page.locator("main .recharts-xAxis .recharts-cartesian-axis-line").first();
  await expect(axis).toHaveCount(1);
  await page.locator("main .recharts-wrapper").first().scrollIntoViewIfNeeded();
  const box = await axis.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width };
  });
  expect(box.width, "the x axis is drawn").toBeGreaterThan(100);
  const tip = page.locator("main .recharts-tooltip-wrapper");
  const out: Array<{ day: string; series: string; value: number }> = [];
  for (let i = 0; i < n; i++) {
    const x = box.x + Math.min(Math.max((box.width * i) / (n - 1), 1), box.width - 1);
    await page.mouse.move(x, box.y - 40);
    let lines: string[] = [];
    await expect
      .poll(async () => {
        lines = ((await tip.innerText().catch(() => "")) || "").split("\n").map((s) => norm(s)).filter(Boolean);
        return lines[0] ?? "";
      }, { message: `tooltip of point ${i}`, timeout: 5_000 })
      .toBe(days[i]);
    out.push({ day: lines[0], series: lines[1] ?? "", value: figure(lines[2] ?? "") });
  }
  await page.mouse.move(1, 1);
  return out;
}

async function settingsKeep(request: APIRequestContext, owner: string) {
  const s = (await call<{ settings?: Record<string, unknown> }>(request, owner, "settings_iface.v1.SettingsService/GetSettings", {}))
    .settings ?? {};
  return { lowStockThreshold: s.lowStockThreshold ?? 0, appTitle: s.appTitle ?? "", refundWindowDays: s.refundWindowDays ?? 0 };
}

async function createUser(
  request: APIRequestContext,
  owner: string,
  role: string,
  email: string,
  name: string,
  warehouseId: string,
): Promise<{ id: string; email: string }> {
  const r = await call<{ user: { id: string } }>(request, owner, "user_iface.v1.UserService/CreateUser", {
    email,
    name,
    password: PASSWORD,
    role,
  });
  // isDefault false, as the Warehouses page sends it: true fails for a user who already has a default (see the
  // card's notes: GrantWarehouseAccess saves the new default before clearing the old one).
  await call(request, owner, "warehouse_iface.v1.WarehouseService/GrantWarehouseAccess", {
    userId: r.user.id,
    warehouseId,
    isDefault: false,
  });
  return { id: r.user.id, email };
}

/** A context signed in as email (tokens from a real Login), with warehouseId active. */
async function contextAs(browser: Browser, request: APIRequestContext, email: string, warehouseId: string) {
  const r = await rpc(request, null, "user_iface.v1.AuthService/Login", { email, password: PASSWORD });
  expect(r.code, `login ${email}: ${r.message}`).toBe("ok");
  const baseURL = test.info().project.use.baseURL as string;
  const ctx = await browser.newContext({
    baseURL,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: baseURL,
          localStorage: [
            { name: "justmart_access_token", value: String(r.body.accessToken) },
            { name: "justmart_refresh_token", value: String(r.body.refreshToken) },
            { name: "justmart_warehouse_id", value: warehouseId },
            { name: "justmart_lang", value: "en" },
          ],
        },
      ],
    },
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/React Router Future Flag/.test(msg.text())) errors.push(msg.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page, errors, token: String(r.body.accessToken) };
}

// ---- one warehouse with one sale, shared by scenarios 1 and 2 --------------------------------------------------------

type Shop = { wh: string; productId: string; ownerId: string; sale: SaleRec };
let shop: Shop | null = null;
async function seededShop(request: APIRequestContext): Promise<Shop> {
  if (shop) return shop;
  const token = await ownerToken(request);
  const m = marker();
  const wh = await createWarehouse(request, token, `SO-${m}`, `Switch-over ${m}`);
  const p = await createStockedProduct(request, token, wh, `SO-${m}`, `Switch-over ${m}`, 11_000, 6_000, 30);
  const sale = await sell(request, token, wh, [{ product: p, qty: 2 }]);
  const day = dayKey(today());
  await expect
    .poll(async () => (await summaryOf(request, token, wh, SALES, [range(day, day)])).revenue, { timeout: 30_000 })
    .toBe(sale.total);
  shop = { wh, productId: p.id, ownerId: await me(request, token), sale };
  return shop;
}

async function expectOldReport(page: Page, lang: Lang, g: string, m: readonly string[], s: Shop) {
  await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
  expect(params(page), `${lang}: the query is exactly the old page's report`).toEqual({ g, m: m.join(","), r: "30d" });
  await expect(page.getByTestId("analytics-shape")).toBeVisible();
  for (const metric of m) await expect(chip(page, metric), `${lang} ${g}: ${metric} chip`).toBeVisible();
  // The headline is drawn and carries this warehouse's figure for the first metric.
  const headline = page.getByTestId("analytics-headline");
  await expect(headline).toBeVisible();
  const want = m[0] === SALES ? s.sale.total : s.sale.lines[0].lineTotal;
  await expect.poll(async () => norm(await headline.innerText()), { message: `${lang} ${g}: headline` }).toContain(money(lang, want));
  // The table holds the row the old page would have shown for this shop.
  const rowKey = g === "daily" ? dayKey(today()) : g === "product" ? s.productId : s.ownerId;
  await expect(page.getByTestId("metric-table").locator(`[data-row-key="${rowKey}"]`), `${lang} ${g}: row ${rowKey}`).toBeVisible();
  // No outer Daily | Product | User strip: the only tabs are the report's own Table | Graph.
  await expect.poll(async () => (await page.getByRole("tab").allTextContents()).map(norm)).toEqual([...L[lang].tabs]);
  for (const old of L[lang].oldTabs) await expect(page.getByRole("tab", { name: old, exact: true })).toHaveCount(0);
  // The crumb trail is just "Analytics".
  expect(await breadcrumbText(page), `${lang} ${g}: breadcrumb`).toBe(L[lang].breadcrumb);
}

// =====================================================================================================================

test.describe("analytics switch-over (t_910f65e5)", () => {
  test("1. an OWNER opening /analytics/{daily,product,user} gets the matching report (exact g/m/r, chips, headline, table), no old tab strip, breadcrumb just Analytics; in en and id; the five oldest paths open Daily", async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const s = await seededShop(request);
    await useWarehouse(page, s.wh);
    for (const lang of ["en", "id"] as const) {
      await useLang(page, lang);
      for (const old of OLD) {
        await page.goto(old.path);
        await expectOldReport(page, lang, old.g, old.m, s);
        expect(await rawKeys(page), `${lang} ${old.path}: raw i18n keys`).toEqual([]);
      }
      for (const alias of ALIASES) {
        await page.goto(alias);
        await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
        expect(params(page), `${lang} ${alias}`).toEqual(DAILY_Q);
        await expect(chip(page, READY)).toBeVisible();
      }
    }
  });

  test("2. Back after any old link leaves to the page before (the redirect is no history entry); a remembered custom report does not beat an old link", async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const s = await seededShop(request);
    await useWarehouse(page, s.wh);
    for (const p of [...OLD.map((o) => o.path), ...ALIASES]) {
      await page.goto("/orders");
      await page.waitForURL((u) => u.pathname === "/orders");
      await expect(page.locator("main")).toBeVisible();
      await page.goto(p);
      await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
      await expect(page.getByTestId("analytics-shape")).toBeVisible();
      await page.goBack();
      await page.waitForURL((u) => u.pathname === "/orders", { timeout: 10_000 });
      // Forward comes back to the report, not to the old path (which would redirect again).
      await page.goForward();
      await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"), { timeout: 10_000 });
    }

    // A remembered custom report (Sales by customer, last 7 days) is what a bare /analytics opens; each old link still
    // opens its own report.
    const key = `justmart_analytics_report_v1:${s.ownerId}`;
    const remembered = "g=customer&m=metrics%2Fsales&r=7d";
    await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [key, remembered] as const);
    await page.goto("/analytics");
    await expect.poll(() => params(page)).toEqual({ g: "customer", m: SALES, r: "7d" });
    for (const old of OLD) {
      await page.goto(old.path);
      await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
      expect(params(page), `${old.path} wins over the remembered report`).toEqual({ g: old.g, m: old.m.join(","), r: "30d" });
      await expect(chip(page, old.m[0])).toBeVisible();
    }
    const stored = await page.evaluate((k) => localStorage.getItem(k), key);
    test.info().annotations.push({ type: "remembered after old links", description: String(stored) });
  });

  test.describe("OWNER dashboard on the Sales metric", () => {
    test.describe.configure({ mode: "serial" });
    let W = "";
    let saleRec: SaleRec | null = null;

    test("3. a fresh warehouse with one sale today: Profit today = Sales SUMMARY profit (fee-inclusive); exactly SUMMARY [today..today] + DAILY [today-6..today]; 7 points, today's revenue last; the tile opens the Sales report", async ({
      page,
      request,
    }) => {
      test.setTimeout(120_000);
      const token = await ownerToken(request);
      const m = marker();
      W = await createWarehouse(request, token, `SD-${m}`, `Switch dash ${m}`);
      const p = await createStockedProduct(request, token, W, `SD-${m}`, `Switch dash ${m}`, 12_500, 7_200, 20);
      const day = dayKey(today());
      const week = Array.from({ length: 7 }, (_, i) => dayKey(addDays(today(), i - 6)));
      await useWarehouse(page, W);

      // Before the sale: nothing today, a flat week of zeros (7 points, quiet days are 0, not gaps).
      await page.goto("/");
      await expect(page.getByRole("link", { name: /Profit today/ })).toBeVisible();
      await expect.poll(() => tileValue(page, "Profit today")).toBe(money("en", 0));
      await expect.poll(() => salesTilesOf(page), { message: "every sales tile before the sale" }).toEqual(
        ownerSalesTiles({ revenue: 0, profit: 0, sales: 0, items: 0 }),
      );
      const before = await readTrend(page, lastWeek());
      expect(before.map((t) => t.day)).toEqual(week);
      expect(before.map((t) => t.value)).toEqual([0, 0, 0, 0, 0, 0, 0]);

      // One sale through the till: 3 units, a 2,000 service fee and a 1,000 cart discount.
      const sale = await sell(request, token, W, [{ product: p, qty: 3 }], { fee: 2_000, cartDiscount: 1_000 });
      saleRec = sale;
      const expected = salesFigures([{ sale }]);
      expect(sale.fee, "the fee is on the sale").toBe(2_000);
      expect(expected.profit, "profit = total (fee included) - COGS").toBe(sale.total - 3 * 7_200);
      await expect
        .poll(async () => (await summaryOf(request, token, W, SALES, [range(day, day)])).profit, { timeout: 30_000 })
        .toBe(expected.profit);

      const calls = recordAnalytics(page);
      const snapshots: string[] = [];
      page.on("request", (r) => {
        if (r.url().endsWith(".SaleService/GetTodaySnapshot")) snapshots.push(r.url());
      });
      await page.goto("/");
      await expect.poll(() => tileValue(page, "Profit today"), { timeout: 15_000 }).toBe(money("en", expected.profit));
      await expect.poll(() => tileValue(page, "Revenue today")).toBe(money("en", sale.total));
      // t_9bfac86a: every sales tile is today's Sales / Product sales headline.
      await expect.poll(() => salesTilesOf(page), { message: "every sales tile after the sale" }).toEqual(
        ownerSalesTiles({ revenue: sale.total, profit: expected.profit, sales: 1, items: 3 }),
      );
      await page.waitForLoadState("networkidle");

      // Exactly the two Sales reads, for this warehouse; no search, nothing of the old service. Since t_9bfac86a the
      // today headline asks Sales AND Product sales (one request: both live on SaleAnalyticService).
      const distinct = [...new Map(calls.map((c) => [JSON.stringify([c.proc, c.body]), c])).values()];
      const dayRange = (from: string, to: string) => [{ dateRangeFilter: { dateMin: from, dateMax: to } }];
      expect(distinct.map((c) => ({ proc: c.proc, body: c.body }))).toEqual(
        expect.arrayContaining([
          {
            proc: `${SALE_ANALYTIC}/MetricData`,
            body: { groupBy: "GROUP_TYPE_SUMMARY", filters: dayRange(day, day), metricIds: [SALES, ITEMS] },
          },
          {
            proc: `${SALE_ANALYTIC}/MetricData`,
            body: { groupBy: "GROUP_TYPE_DAILY", filters: dayRange(week[0], day), keys: { days: { days: week } }, metricIds: [SALES] },
          },
        ]),
      );
      expect(distinct, `analytic requests: ${JSON.stringify(distinct)}`).toHaveLength(2);
      expect(snapshots, "the OWNER Dashboard asks no live snapshot (t_9bfac86a)").toEqual([]);
      expect(calls.every((c) => c.wh === W), "every analytic read names the active warehouse").toBe(true);
      test.info().annotations.push({ type: "analytic requests on one Dashboard load", description: String(calls.length) });

      // The chart: 7 points oldest first, today last with today's (fee-inclusive) revenue, series "Revenue" in slot 0.
      await expect(page.getByText("Last 7 days · revenue")).toBeVisible();
      const trend = await readTrend(page, lastWeek());
      expect(trend.map((t) => t.day)).toEqual(week);
      expect(trend.map((t) => t.value)).toEqual([0, 0, 0, 0, 0, 0, expected.revenue]);
      expect(new Set(trend.map((t) => t.series))).toEqual(new Set(["Revenue"]));
      await expect(page.locator("main path.recharts-area-curve")).toHaveCount(1);
      expect(await page.locator("main path.recharts-area-curve").getAttribute("stroke")).toBe("var(--chakra-colors-blue-600)");

      // In Bahasa the series is the Sales metric's "Pendapatan".
      await useLang(page, "id");
      await page.goto("/");
      await expect.poll(() => tileValue(page, "Laba hari ini")).toBe(money("id", expected.profit));
      const trendId = await readTrend(page, lastWeek());
      expect(new Set(trendId.map((t) => t.series))).toEqual(new Set(["Pendapatan"]));
      expect(trendId[6].value).toBe(expected.revenue);

      // The profit tile opens Sales by day, last 30 days.
      await page.getByRole("link", { name: /Laba hari ini/ }).click();
      await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
      expect(new URL(page.url()).search).toBe("?g=daily&m=metrics%2Fsales&r=30d");
      await expect(chip(page, SALES)).toBeVisible();
    });

    test("4. that sale refunded today: every sales tile (Revenue, Profit, Sales, Items sold, Avg basket) and today's trend point go back to what they were before the sale", async ({
      page,
      request,
    }) => {
      test.skip(!saleRec, "needs scenario 3's sale");
      const token = await ownerToken(request);
      const day = dayKey(today());
      await refund(request, token, saleRec!.id, true);
      await expect
        .poll(async () => summaryOf(request, token, W, SALES, [range(day, day)]), { timeout: 30_000 })
        .toEqual(expect.objectContaining({ revenue: 0, profit: 0, cogs: 0, salesCount: 0 }));
      await expect
        .poll(async () => (await summaryOf(request, token, W, ITEMS, [range(day, day)])).qtySold, { timeout: 30_000 })
        .toBe(0);

      await useWarehouse(page, W);
      await page.goto("/");
      await expect.poll(() => tileValue(page, "Profit today"), { timeout: 15_000 }).toBe(money("en", 0));
      const trend = await readTrend(page, lastWeek());
      expect(trend[6]).toEqual({ day, series: "Revenue", value: 0 });
      // t_9bfac86a: made and refunded the same day, the sale nets to zero on EVERY sales tile: they read exactly what
      // they read before the sale (scenario 3's fresh warehouse: all zero, Avg basket 0).
      await expect
        .poll(() => salesTilesOf(page), { message: "every sales tile back to before the sale" })
        .toEqual(ownerSalesTiles({ revenue: 0, profit: 0, sales: 0, items: 0 }));
      test.info().annotations.push({ type: "after the same-day refund", description: JSON.stringify(await salesTilesOf(page)) });
    });
  });

  test("5. Admin dashboard (low stock, expiring 30d, + active Rx in pharmacy mode) and CASHIER / APOTEKER dashboard (My shift) read the same figures as before the split", async ({
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const owner = await ownerToken(request);
    const m = marker();
    const W = await createWarehouse(request, owner, `SR-${m}`, `Switch roles ${m}`);
    const pA = await createStockedProduct(request, owner, W, `SRA-${m}`, `Switch roles A ${m}`, 9_000, 4_000, 50);
    // A lot expiring in 10 days (counted by "Expiring in 30 days") next to the never-expiring one.
    await addStock(request, owner, W, pA.id, `SRA-${m}-X`, 4_000, 5, dayKey(addDays(today(), 10)));
    const pB = await createStockedProduct(request, owner, W, `SRB-${m}`, `Switch roles B ${m}`, 5_000, 2_000, 2);
    const admin = await createUser(request, owner, "ROLE_PHARMACIST", `so-admin-${m.toLowerCase()}@e2e.local`, `SO Admin ${m}`, W);
    const cashier = await createUser(request, owner, "ROLE_CASHIER", `so-cashier-${m.toLowerCase()}@e2e.local`, `SO Cashier ${m}`, W);

    const cashierSale = await sell(request, await login(request, cashier.email, PASSWORD), W, [{ product: pA, qty: 2 }]);

    const expectNoOwnerParts = async (page: Page, who: string) => {
      await expect(page.getByText("Business health · today"), `${who}: no owner section`).toHaveCount(0);
      await expect(page.getByText("Last 7 days · revenue"), `${who}: no trend`).toHaveCount(0);
      await expect(page.locator("main .recharts-surface")).toHaveCount(0);
    };

    const adminDashboard = async (pharmacy: boolean) => {
      const u = await contextAs(browser, request, admin.email, W);
      try {
        const calls = recordAnalytics(u.page);
        const low = await call<{ total?: number }>(request, u.token, "inventory_iface.v1.ProductService/ListLowStock", { limit: 25, offset: 0 }, W);
        const now = Math.floor(Date.now() / 1000);
        const exp = await call<{ total?: number }>(
          request,
          u.token,
          "inventory_iface.v1.BatchService/ListBatches",
          { onlyInStock: true, dateField: "expiry", fromUnix: String(now), toUnix: String(now + 30 * 86400), limit: 1 },
          W,
        );
        expect(Number(exp.total ?? 0), "this warehouse holds exactly one lot expiring within 30 days").toBe(1);
        const rx = pharmacy
          ? await call<{ prescriptions?: unknown[] }>(request, u.token, "prescription_iface.v1.PrescriptionService/ListPrescriptions", {
              status: "ACTIVE",
              limit: 1000,
            })
          : null;
        await u.page.goto("/");
        await expect(u.page.getByRole("heading", { name: "Inventory health" })).toBeVisible();
        const want = [
          { label: "Low stock", value: String(Number(low.total ?? 0)), href: "/products" },
          { label: "Expiring in 30 days", value: "1", href: "/inventory/batches" },
          ...(pharmacy ? [{ label: "Active prescriptions", value: String(rx!.prescriptions?.length ?? 0), href: "/prescriptions" }] : []),
        ];
        await expect.poll(() => tiles(u.page), { message: `Admin tiles (pharmacy=${pharmacy})` }).toEqual(want);
        await expectNoOwnerParts(u.page, "Admin");
        await u.page.waitForLoadState("networkidle");
        expect(calls, "Admin's dashboard reads no analytic metric").toEqual([]);
        expect(u.errors).toEqual([]);
        test.info().annotations.push({ type: `Admin tiles (pharmacy=${pharmacy})`, description: JSON.stringify(want) });
      } finally {
        await u.ctx.close();
      }
    };

    const shiftDashboard = async (email: string, sale: SaleRec, units: number, who: string) => {
      const u = await contextAs(browser, request, email, W);
      try {
        const calls = recordAnalytics(u.page);
        await u.page.goto("/");
        await expect(u.page.getByRole("heading", { name: "My shift · today" })).toBeVisible();
        const last = await u.page.evaluate(
          (ms) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(ms).replace(/[\u00a0\u202f]/g, " "),
          sale.completedAt * 1000,
        );
        await expect
          .poll(() => tiles(u.page), { message: `${who} tiles` })
          .toEqual([
            { label: "My revenue", value: money("en", sale.total), href: "/orders" },
            { label: "My sales", value: "1", href: "/orders" },
            { label: "My items", value: String(units), href: "/orders" },
            { label: "My last sale", value: last, href: "/orders" },
          ]);
        await expectNoOwnerParts(u.page, who);
        await expect(u.page.getByText("Inventory health")).toHaveCount(0);
        await u.page.waitForLoadState("networkidle");
        expect(calls, `${who}'s dashboard reads no analytic metric`).toEqual([]);
        expect(u.errors).toEqual([]);
      } finally {
        await u.ctx.close();
      }
    };

    // Retail.
    await adminDashboard(false);
    await shiftDashboard(cashier.email, cashierSale, 2, "Cashier");

    // Pharmacy mode: the APOTEKER exists only there, and the Admin gains Active prescriptions.
    const keep = await settingsKeep(request, owner);
    try {
      await call(request, owner, "settings_iface.v1.SettingsService/UpdateSettings", { ...keep, businessType: "BUSSINESS_TYPE_PHARMACY_SHOP" });
      const apoteker = await createUser(request, owner, "ROLE_APOTEKER", `so-apoteker-${m.toLowerCase()}@e2e.local`, `SO Apoteker ${m}`, W);
      const apotekerSale = await sell(request, await login(request, apoteker.email, PASSWORD), W, [{ product: pB, qty: 1 }]);
      const customer = await createCustomer(request, owner, `SO Pasien ${m}`);
      await call(request, owner, "prescription_iface.v1.PrescriptionService/CreatePrescription", {
        customerId: customer,
        issuerName: `dr. Switch ${m}`,
        issuedAt: dayKey(today()),
        items: [{ productId: pA.id, prescribedQty: 2 }],
      });
      await adminDashboard(true);
      await shiftDashboard(apoteker.email, apotekerSale, 1, "Apoteker");
    } finally {
      await call(request, owner, "settings_iface.v1.SettingsService/UpdateSettings", { ...keep, businessType: "BUSSINESS_TYPE_RETAIL" });
    }
  });

  test("6. the old AnalyticsService answers 404 with or without a token; SaleAnalyticService and StockAnalyticService answer", async ({
    request,
  }) => {
    const token = await ownerToken(request);
    for (const name of ["DailyMetric", "ProductMetric", "UserMetric"]) {
      for (const t of [token, null]) {
        const r = await rpc(request, t, `analytics_iface.v1.AnalyticsService/${name}`, {});
        expect(r.status, `${name} (${t ? "owner" : "no token"}): ${r.code} ${r.message}`).toBe(404);
      }
    }
    const day = dayKey(today());
    for (const [proc, metric] of [
      [`${SALE_ANALYTIC}/MetricData`, SALES],
      [`${SALE_ANALYTIC}/MetricData`, ITEMS],
      [`${STOCK_ANALYTIC}/MetricData`, READY],
    ] as const) {
      const r = await rpc(request, token, proc, { groupBy: "GROUP_TYPE_SUMMARY", filters: [range(day, day)], metricIds: [metric] });
      expect(r.code, `${proc} ${metric}: ${r.message}`).toBe("ok");
    }
    const s = await rpc(request, token, `${SALE_ANALYTIC}/MetricSearch`, {
      groupBy: "GROUP_TYPE_PRODUCT",
      filters: [range(day, day)],
      sort: { metricId: ITEMS, field: "item_revenue", sortType: "SORT_TYPE_DESC" },
      page: { offset: 0, limit: 5 },
    });
    expect(s.code, s.message).toBe("ok");
  });

  test("7. no raw i18n key on /, /analytics (bare, each old link, its Graph tab) and /purchasing, in en and id", async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const s = await seededShop(request);
    await useWarehouse(page, s.wh);
    const found: Record<string, string[]> = {};
    for (const lang of ["en", "id"] as const) {
      await useLang(page, lang);
      const visit = async (label: string, url: string, ready: () => Promise<void>) => {
        await page.goto(url);
        await ready();
        await page.waitForLoadState("networkidle");
        const keys = await rawKeys(page);
        if (keys.length) found[`${lang} ${label}`] = keys;
      };
      await visit("/", "/", async () => {
        await expect(page.locator("main dt").first()).toBeVisible();
        await readTrend(page, lastWeek()); // the tooltip's text too
        await page.mouse.move(page.viewportSize()!.width - 50, 300);
      });
      await visit("/analytics", "/analytics", async () => expect(page.getByTestId("analytics-headline")).toBeVisible());
      for (const old of OLD) {
        await visit(old.path, old.path, async () => expect(page.getByTestId("metric-table")).toBeVisible());
        await page.getByRole("tab").nth(1).click();
        await expect(page.getByTestId("analytics-graphs")).toBeVisible();
        const keys = await rawKeys(page);
        if (keys.length) found[`${lang} ${old.path} graph`] = keys;
      }
      await visit("/purchasing", "/purchasing", async () => expect(page.getByRole("tab").first()).toBeVisible());
    }
    expect(found).toEqual({});
  });
});

// =====================================================================================================================
// Scenario 4, the cross-day case (needs a backdated sale): a sale made YESTERDAY and refunded TODAY. The Sales and
// Product sales metrics book the refund on the refund's local day, and since t_9bfac86a (the owner's decision 4,
// 2026-12-11) every OWNER sales tile reads them: today shows minus the sale on Revenue, Profit, Sales and Items sold,
// and Avg basket is 0 (sales <= 0). A CASHIER's My shift is still the live snapshot of their own COMPLETED sales of
// today, so their yesterday's sale refunded today moves nothing there. Three steps:
//   1. JUSTMART_SO_PHASE=seed JUSTMART_SO_MANIFEST=<file>   (server running) the two sales, each in a new warehouse
//   2. server stopped: python analytics-data-layer.backdate.py <file> <justmart.db>   (moves them to yesterday)
//   3. JUSTMART_SO_PHASE=verify JUSTMART_SO_MANIFEST=<file> (server rebooted) refund them today, read the Dashboards
// =====================================================================================================================

const SO_PHASE = process.env.JUSTMART_SO_PHASE ?? "";
const SO_MANIFEST = process.env.JUSTMART_SO_MANIFEST ?? "";
type SoManifest = {
  movements: never[];
  saleDates: Array<{ saleId: string; at: string }>;
  wh: string;
  sale: SaleRec;
  yesterday: string;
  /** t_9bfac86a: a cashier's sale, in a warehouse of its own. */
  cashier?: { wh: string; email: string; id: string; sale: SaleRec };
};

const TILE_LABELS = {
  en: ["Revenue today", "Profit today", "Sales today", "Items sold today", "Avg basket"],
  id: ["Pendapatan hari ini", "Laba hari ini", "Transaksi hari ini", "Item terjual hari ini", "Rata-rata transaksi"],
} as const;
function salesTilesIn(lang: Lang, t: TodayFigures) {
  const [revenue, profit, sales, items, basket] = TILE_LABELS[lang];
  return [
    { label: revenue, value: money(lang, t.revenue), href: "/orders" },
    { label: profit, value: money(lang, t.profit), href: SALES_LINK },
    { label: sales, value: String(t.sales), href: "/orders" },
    { label: items, value: String(t.items), href: "/orders" },
    { label: basket, value: money(lang, t.sales > 0 ? Math.round(t.revenue / t.sales) : 0), href: "/orders" },
  ];
}

/** The analytics report's headline for today (Sales + Product sales by day, r=today): Revenue, Profit, Sales, Units sold. */
async function reportToday(page: Page) {
  const q = new URLSearchParams({ g: "daily", m: `${SALES},${ITEMS}`, r: "today" });
  await page.goto(`/analytics?${q.toString()}`);
  const labels = ["Revenue", "Profit", "Sales", "Units sold"];
  let got: Record<string, string> = {};
  await expect
    .poll(
      async () => {
        const all = await page
          .getByTestId("analytics-headline")
          .locator("dl")
          .evaluateAll((dls) =>
            dls.map((dl) => [
              (dl.querySelector("dt")?.textContent ?? "").trim(),
              ([...dl.children][1]?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim(),
            ]),
          );
        got = Object.fromEntries(all);
        return labels.every((l) => got[l] !== undefined && got[l] !== "—");
      },
      { message: "the report headline for today", timeout: 15_000 },
    )
    .toBe(true);
  return { revenue: got.Revenue, profit: got.Profit, sales: got.Sales, items: got["Units sold"] };
}

/** Today's Sales and Product sales headlines of a warehouse, as the four tile figures. */
async function todayFigures(request: APIRequestContext, token: string, wh: string): Promise<TodayFigures> {
  const day = dayKey(today());
  const s = await summaryOf(request, token, wh, SALES, [range(day, day)]);
  const i = await summaryOf(request, token, wh, ITEMS, [range(day, day)]);
  return { revenue: s.revenue, profit: s.profit, sales: s.salesCount, items: i.qtySold };
}

test.describe("analytics switch-over: a sale from yesterday refunded today (cross-day refund)", () => {
  test("4b-seed. one sale in a new warehouse, to be dated yesterday (+ a cashier's sale in another)", async ({ request }) => {
    test.skip(SO_PHASE !== "seed" || !SO_MANIFEST, "needs JUSTMART_SO_PHASE=seed and JUSTMART_SO_MANIFEST");
    const token = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, token, `SY-${m}`, `Switch yesterday ${m}`);
    const p = await createStockedProduct(request, token, wh, `SY-${m}`, `Switch yesterday ${m}`, 10_000, 6_500, 10);
    const sale = await sell(request, token, wh, [{ product: p, qty: 2 }], { fee: 1_000 });
    const yesterday = dayKey(addDays(today(), -1));

    const whC = await createWarehouse(request, token, `SYC-${m}`, `Switch yesterday cashier ${m}`);
    const pc = await createStockedProduct(request, token, whC, `SYC-${m}`, `Switch yesterday C ${m}`, 7_000, 3_000, 10);
    const cashier = await createUser(request, token, "ROLE_CASHIER", `sy-cashier-${m.toLowerCase()}@e2e.local`, `SY Cashier ${m}`, whC);
    const cSale = await sell(request, await login(request, cashier.email, PASSWORD), whC, [{ product: pc, qty: 3 }]);

    const out: SoManifest = {
      movements: [],
      saleDates: [
        { saleId: sale.id, at: `${yesterday} 10:00:00` },
        { saleId: cSale.id, at: `${yesterday} 10:30:00` },
      ],
      wh,
      sale,
      yesterday,
      cashier: { wh: whC, email: cashier.email, id: cashier.id, sale: cSale },
    };
    fs.writeFileSync(SO_MANIFEST, JSON.stringify(out, null, 2));
  });

  test("4b. a sale made yesterday and refunded today: every OWNER sales tile is minus that sale today (Revenue, Profit, Sales -1, Items, Avg basket 0) and equals the report's headline; yesterday's trend point keeps it; a cashier's My shift is unmoved", async ({
    browser,
    page,
    request,
  }) => {
    test.setTimeout(180_000);
    test.skip(SO_PHASE !== "verify" || !SO_MANIFEST, "needs JUSTMART_SO_PHASE=verify and JUSTMART_SO_MANIFEST");
    const man = JSON.parse(fs.readFileSync(SO_MANIFEST, "utf8")) as SoManifest;
    const token = await ownerToken(request);
    const day = dayKey(today());
    const profit = man.sale.total - man.sale.cogs;
    const zero: TodayFigures = { revenue: 0, profit: 0, sales: 0, items: 0 };
    // Before the refund: the sale is yesterday's, today is empty, on the API and on every tile.
    expect((await summaryOf(request, token, man.wh, SALES, [range(man.yesterday, man.yesterday)])).profit).toBe(profit);
    expect(await todayFigures(request, token, man.wh), "today before the refund").toEqual(zero);
    await useWarehouse(page, man.wh);
    await page.goto("/");
    await expect.poll(() => salesTilesOf(page), { message: "tiles before the refund", timeout: 15_000 }).toEqual(ownerSalesTiles(zero));

    await refund(request, token, man.sale.id, true);
    const minus: TodayFigures = { revenue: -man.sale.total, profit: -profit, sales: -1, items: -unitsOf(man.sale) };
    await expect.poll(() => todayFigures(request, token, man.wh), { timeout: 30_000, message: "the refund folded" }).toEqual(minus);
    expect((await summaryOf(request, token, man.wh, SALES, [range(man.yesterday, man.yesterday)])).profit, "yesterday keeps the sale").toBe(profit);

    await page.goto("/");
    await expect.poll(() => tileValue(page, "Profit today"), { timeout: 15_000 }).toBe(money("en", -profit));
    await expect
      .poll(() => salesTilesOf(page), { message: "every sales tile is minus the refunded sale", timeout: 15_000 })
      .toEqual(ownerSalesTiles(minus));
    const dash = await salesTilesOf(page);
    const trend = await readTrend(page, lastWeek());
    test.info().annotations.push({
      type: "yesterday's sale refunded today (Revenue | Profit | Sales | Items | Avg basket | trend yesterday, today)",
      description: `${dash.map((t) => t.value).join(" | ")} | ${trend[5].value}, ${trend[6].value}`,
    });
    expect(trend[5]).toEqual({ day: man.yesterday, series: "Revenue", value: man.sale.total });
    expect(trend[6]).toEqual({ day, series: "Revenue", value: -man.sale.total });

    // Scenario 4 on the cross-day case: the tiles equal the report's headline for today.
    const rep = await reportToday(page);
    expect({ revenue: dash[0].value, profit: dash[1].value, sales: dash[2].value, items: dash[3].value }, "Dashboard = report headline (today)").toEqual(rep);
    test.info().annotations.push({ type: "report headline r=today", description: JSON.stringify(rep) });

    // In Bahasa, on a phone.
    {
      const info = test.info();
      const ctx = await browser.newContext({
        baseURL: info.project.use.baseURL,
        storageState: info.project.use.storageState as string,
        viewport: { width: 390, height: 844 },
      });
      try {
        const ph = await ctx.newPage();
        const errors: string[] = [];
        ph.on("console", (msg) => {
          if (msg.type() === "error" && !/React Router Future Flag/.test(msg.text())) errors.push(msg.text());
        });
        await useWarehouse(ph, man.wh);
        await useLang(ph, "id");
        await ph.goto("/");
        await expect
          .poll(async () => (await tiles(ph)).slice(0, 5), { message: "id phone tiles", timeout: 15_000 })
          .toEqual(salesTilesIn("id", minus));
        test.info().annotations.push({ type: "id phone tiles", description: JSON.stringify((await tiles(ph)).slice(0, 5)) });
        expect(errors).toEqual([]);
      } finally {
        await ctx.close();
      }
    }

    // A cashier's sale from yesterday refunded today (by the owner): the owner's tiles of that warehouse take it back
    // too; the cashier's My shift (the live snapshot of their COMPLETED sales of today) stays empty.
    if (!man.cashier) {
      test.info().annotations.push({ type: "cashier case", description: "not in this manifest (seeded before t_9bfac86a)" });
      return;
    }
    const c = man.cashier;
    const cProfit = c.sale.total - c.sale.cogs;
    expect(await todayFigures(request, token, c.wh), "the cashier's warehouse today before the refund").toEqual(zero);
    await refund(request, token, c.sale.id, true);
    const cMinus: TodayFigures = { revenue: -c.sale.total, profit: -cProfit, sales: -1, items: -unitsOf(c.sale) };
    await expect.poll(() => todayFigures(request, token, c.wh), { timeout: 30_000, message: "the cashier sale's refund folded" }).toEqual(cMinus);
    await useWarehouse(page, c.wh);
    await page.goto("/");
    await expect
      .poll(() => salesTilesOf(page), { message: "owner tiles of the cashier's warehouse", timeout: 15_000 })
      .toEqual(ownerSalesTiles(cMinus));

    const u = await contextAs(browser, request, c.email, c.wh);
    try {
      const reads: string[] = [];
      u.page.on("request", (r) => {
        const mm = r.url().match(/\/api\/([\w.]+\/(?:MetricData|MetricSearch|GetTodaySnapshot))$/);
        if (mm) reads.push(mm[1]);
      });
      await u.page.goto("/");
      await expect(u.page.getByRole("heading", { name: "My shift · today" })).toBeVisible({ timeout: 15_000 });
      await u.page.waitForLoadState("networkidle");
      await expect
        .poll(() => tiles(u.page), { message: "the cashier's My shift" })
        .toEqual([
          { label: "My revenue", value: money("en", 0), href: "/orders" },
          { label: "My sales", value: "0", href: "/orders" },
          { label: "My items", value: "0", href: "/orders" },
          { label: "My last sale", value: "—", href: "/orders" },
        ]);
      const snap = await call<{ revenue?: string; saleCount?: string; itemsSold?: string }>(
        request,
        u.token,
        "pos_iface.v1.SaleService/GetTodaySnapshot",
        { cashierUserId: c.id },
        c.wh,
      );
      expect([Number(snap.revenue ?? 0), Number(snap.saleCount ?? 0), Number(snap.itemsSold ?? 0)], "the snapshot is empty").toEqual([0, 0, 0]);
      expect(reads.filter((r) => r.endsWith("/GetTodaySnapshot")).length, "My shift reads the live snapshot").toBeGreaterThanOrEqual(1);
      expect(reads.filter((r) => !r.endsWith("/GetTodaySnapshot")), "My shift reads no analytic metric").toEqual([]);
      expect(u.errors).toEqual([]);
    } finally {
      await u.ctx.close();
    }
  });
});
