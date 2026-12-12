import type { Page, Request } from "@playwright/test";

import { expect, test } from "./_helpers";
import {
  SALE_ANALYTIC,
  SALES,
  addDays,
  createStockedProduct,
  createWarehouse,
  dayKey,
  marker,
  me,
  ownerToken,
  range,
  rpc,
  salesFigures,
  sell,
  summaryOf,
  today,
} from "./_saleReport";

// Analytics after the switch-over (CLAUDE.md "Analytics"): /analytics is the one composed report, the old pages'
// links open the report that asks their question, the Dashboard's profit tile and 7-day trend read the Sales metric,
// and the old AnalyticsService is gone. Pre-authenticated as the OWNER via the `setup` project.

const ITEMS = "metrics/sales/items";
const READY = "metrics/stock/ready";

const params = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());
const chip = (page: Page, metric: string) => page.getByTestId(`analytics-chip-${metric.replaceAll("/", "-")}`);
const norm = (s: string) => s.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
/** A figure as the page prints it (Rp 12,345 / -Rp 1,000 / 12,345), as a number. */
const parseFigure = (s: string) => Number(norm(s).replace(/[^\d-]/g, "") || "NaN");

/** The report each old page now opens: its group, its metrics (the old page's columns), the old 30-day range. */
const OLD_PAGES = [
  { path: "/analytics/daily", g: "daily", m: [SALES, READY] },
  { path: "/analytics/product", g: "product", m: [ITEMS, READY] },
  { path: "/analytics/user", g: "user", m: [SALES] },
] as const;

const DAILY = OLD_PAGES[0];

async function expectReport(page: Page, g: string, m: readonly string[]) {
  await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
  expect(params(page)).toEqual({ g, m: m.join(","), r: "30d" });
  await expect(page.getByTestId("analytics-shape")).toBeVisible();
  await expect(page.getByTestId("analytics-headline")).toBeVisible();
  for (const metric of m) await expect(chip(page, metric), `${g}: ${metric} chip`).toBeVisible();
  // The old pages' outer tab strip (Daily | Product | User) is gone; the report's own strip is Table | Graph.
  for (const old of ["Daily", "User"]) await expect(page.getByRole("tab", { name: old, exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Table" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Graph" })).toBeVisible();
}

/** Every analytic RPC the page sends from now on (the transport speaks Connect JSON). */
function recordAnalytics(page: Page) {
  const calls: Array<{ proc: string; body: Record<string, unknown> }> = [];
  page.on("request", (req: Request) => {
    const m = req.url().match(/\/api\/([\w.]+(?:Analytic|Analytics)Service\/\w+)$/);
    if (m) calls.push({ proc: m[1], body: (req.postDataJSON() ?? {}) as Record<string, unknown> });
  });
  return calls;
}

test.describe("analytics", () => {
  test("/analytics serves the composed report (no redirect)", async ({ page }) => {
    await page.goto("/analytics");
    await expect(page.getByTestId("analytics-shape")).toBeVisible();
    await expect(page.getByTestId("analytics-headline")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/analytics");
    await expect.poll(() => new URL(page.url()).searchParams.get("g")).toBeTruthy();
  });

  for (const old of OLD_PAGES) {
    test(`${old.path} opens the ${old.g} report with the old page's columns`, async ({ page }) => {
      await page.goto(old.path);
      await expectReport(page, old.g, old.m);
    });
  }

  test("the five oldest analytics paths open the Daily report too", async ({ page }) => {
    for (const path of ["sales", "margins", "operations", "profitability", "inventory"]) {
      await page.goto(`/analytics/${path}`);
      await expectReport(page, DAILY.g, DAILY.m);
    }
  });

  test("an old link is replaced, not stacked: Back leaves the report instead of bouncing into it", async ({ page }) => {
    await page.goto("/orders");
    await page.goto("/analytics/product");
    await expectReport(page, "product", [ITEMS, READY]);
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/orders");
  });

  test("an old link wins over the remembered report", async ({ page, request }) => {
    // A remembered custom report (Sales by cashier, last 7 days) is what a bare /analytics opens; an old link names
    // its own report instead.
    const key = `justmart_analytics_report_v1:${await me(request, await ownerToken(request))}`;
    await page.addInitScript((k) => localStorage.setItem(k, "g=user&m=metrics%2Fsales&r=7d"), key);
    await page.goto("/analytics");
    await expect.poll(() => params(page)).toEqual({ g: "user", m: SALES, r: "7d" });
    await page.goto("/analytics/daily");
    await expectReport(page, DAILY.g, DAILY.m);
  });

  test("changing the date range refetches without console errors (BigInt regression)", async ({ page }) => {
    await page.goto("/analytics/daily");
    await expectReport(page, DAILY.g, DAILY.m);

    // The Grafana-style <DateRangeFilter>: its trigger carries the CURRENT range label; the popover lists the quick
    // ranges as buttons (unmountOnExit, so a closed list never collides with the trigger's name).
    const filters = page.getByTestId("analytics-filters");
    let current = "Last 30 days";
    const pick = async (label: string, r: string) => {
      await filters.getByRole("button", { name: current }).click();
      await page.getByRole("button", { name: label, exact: true }).click();
      current = label;
      await expect.poll(() => params(page).r).toBe(r);
      await expect(filters.getByRole("button", { name: label })).toBeVisible();
    };
    await pick("Last 7 days", "7d");
    await pick("Today", "today");
    await pick("Last 30 days", "30d");

    // No further assertion: the page fixture in _helpers.ts fails the test on any console error.
    await page.waitForLoadState("networkidle");
  });

  test("the old AnalyticsService is gone from the API", async ({ request }) => {
    const token = await ownerToken(request);
    for (const rpcName of ["DailyMetric", "ProductMetric", "UserMetric"]) {
      const r = await rpc(request, token, `analytics_iface.v1.AnalyticsService/${rpcName}`, {});
      expect(r.status, `${rpcName}: ${r.code} ${r.message}`).toBe(404);
    }
    // The metric services that replaced it still answer.
    const day = dayKey(today());
    const r = await rpc(request, token, `${SALE_ANALYTIC}/MetricData`, {
      groupBy: "GROUP_TYPE_SUMMARY",
      filters: [range(day, day)],
      metricIds: [SALES],
    });
    expect(r.code, r.message).toBe("ok");
  });
});

test.describe("dashboard reads the Sales metric", () => {
  test("OWNER: today's profit is the Sales headline over today; the 7-day trend asks the Sales metric by day", async ({
    page,
    request,
  }) => {
    test.setTimeout(90_000);
    // A warehouse of its own, so today's figures are exactly the one sale made here.
    const token = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, token, `AN-${m}`, `Analytics dashboard ${m}`);
    const product = await createStockedProduct(request, token, wh, `AN-${m}`, `Analytics dash ${m}`, 12_500, 7_200, 20);
    const sale = await sell(request, token, wh, [{ product, qty: 3 }]);
    const expected = salesFigures([{ sale }]);
    expect(expected.profit, "the sale makes a profit").toBeGreaterThan(0);

    // The report is fed by events: wait for the fold to book the sale.
    const day = dayKey(today());
    await expect
      .poll(async () => (await summaryOf(request, token, wh, SALES, [range(day, day)])).profit, { timeout: 30_000 })
      .toBe(expected.profit);

    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), wh);
    const calls = recordAnalytics(page);
    await page.goto("/");

    const tile = page.getByRole("link", { name: /Profit today/ });
    await expect(tile).toBeVisible();
    await expect.poll(async () => parseFigure((await tile.innerText()).replace("Profit today", ""))).toBe(expected.profit);

    // Revenue today and Profit today both read the Sales metric's headline over today (since t_9bfac86a every sales
    // tile does): revenue is fee-inclusive, and both name the one sale.
    const revenueTile = page.getByRole("link", { name: /Revenue today/ });
    await expect
      .poll(async () => parseFigure((await revenueTile.innerText()).replace("Revenue today", "")))
      .toBe(expected.revenue);

    // What the Dashboard asked: the Sales + Product sales headline over today (one request, both on SaleAnalyticService),
    // and the Sales metric for the last 7 days (today included, oldest first). Nothing of the old AnalyticsService.
    await expect.poll(() => calls.filter((c) => c.proc.endsWith("SaleAnalyticService/MetricData")).length).toBeGreaterThanOrEqual(2);
    expect(calls.filter((c) => c.proc.startsWith("analytics_iface."))).toEqual([]);
    const data = calls.filter((c) => c.proc === `${SALE_ANALYTIC}/MetricData`).map((c) => c.body);
    const dayRange = (from: string, to: string) => [{ dateRangeFilter: { dateMin: from, dateMax: to } }];
    expect(data).toContainEqual({ groupBy: "GROUP_TYPE_SUMMARY", filters: dayRange(day, day), metricIds: [SALES, ITEMS] });
    const week = Array.from({ length: 7 }, (_, i) => dayKey(addDays(today(), i - 6)));
    expect(data).toContainEqual({
      groupBy: "GROUP_TYPE_DAILY",
      filters: dayRange(week[0], day),
      keys: { days: { days: week } },
      metricIds: [SALES],
    });
    // A time group sorted by its period asks no search: the browser lists the days itself.
    expect(calls.filter((c) => c.proc.endsWith("/MetricSearch"))).toEqual([]);

    // The trend is drawn (one series: a filled area), under the "Last 7 days" title.
    await expect(page.getByText(/Last 7 days/i).first()).toBeVisible();
    await expect(page.locator("main .recharts-area").first()).toBeVisible();

    // The profit tile opens the Sales report (by day, last 30 days).
    await tile.click();
    await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
    expect(params(page)).toEqual({ g: "daily", m: SALES, r: "30d" });
  });
});
