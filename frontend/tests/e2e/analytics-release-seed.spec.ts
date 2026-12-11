import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

import type { Browser, Page } from "@playwright/test";

import { addDays, dayKey, today } from "./_saleReport";
import { expect, test } from "./_helpers";

// The release video's demo shop (release/seed-demo.mjs), after its backdate (phase 2) and a server RESTART: the
// analytics reports are event-fed, the backdate moves a month of sales and stock movements into the past behind the
// server's back and drops every analytic_report_builds row, so the next boot must rebuild the reports from the moved
// history. Without that rebuild the whole month sits on today: one spike in the video's Analytics chapter.
//
// Needs a throwaway instance (its own port, SQLite file and events dir), seeded and backdated, then restarted:
//   1. start the binary with a copy of release/demo.config.yaml (own port)
//   2. node release/seed-demo.mjs --base <url>                 (phase 1, the API; no --db)
//   3. stop the server; node release/seed-demo.mjs --backdate-only --db <demo.db>
//   4. start the server again (its log: "rebuilt the sale report tables", "rebuilt the stock report tables")
//   5. JUSTMART_TESTER_URL=<url> JUSTMART_RELEASE_DEMO_DB=<demo.db> npx playwright test analytics-release-seed.spec.ts
//
// The truth is read straight from the demo database (read-only; WAL, safe while the server runs): the COMPLETED sales
// of the owner's default warehouse by their LOCAL completion day. The runner's zone is the shop's (Asia/Jakarta), as
// in every other spec of this suite. Without JUSTMART_RELEASE_DEMO_DB the whole file is skipped.

const DEMO_DB = process.env.JUSTMART_RELEASE_DEMO_DB ?? "";
const SALES = "metrics/sales";
const PHONE = { width: 390, height: 844 };

const MONEY = new Intl.NumberFormat("en-US", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const money = (v: number) => norm(MONEY.format(v));
/** A figure as the page prints it, back to a number ("IDR 9,600" -> 9600). */
const figure = (s: string) => Number(norm(s).replace(/[^\d-]/g, "") || "0");

type Day = { count: number; revenue: number; items: number };
type Truth = { warehouseId: string; days: Map<string, Day> };

/** "2026-11-11 09:00:00.1234567+07:00" (GORM's SQLite shape) -> the local day of that instant. */
function localDay(stamp: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(stamp);
  if (!m) throw new Error(`unexpected timestamp shape: ${stamp}`);
  return dayKey(new Date(`${m[1]}T${m[2]}${m[3] ?? "Z"}`));
}

function readTruth(): Truth {
  const db = new DatabaseSync(DEMO_DB, { readOnly: true });
  try {
    const wh = db.prepare("SELECT id FROM warehouses WHERE is_default = 1").get() as { id: string };
    const days = new Map<string, Day>();
    const sales = db
      .prepare("SELECT id, completed_at, total FROM sales WHERE status = 'COMPLETED' AND warehouse_id = ?")
      .all(wh.id) as Array<{ id: string; completed_at: string; total: number }>;
    const items = db.prepare("SELECT COALESCE(SUM(base_qty), 0) AS q FROM sale_items WHERE sale_id = ?");
    for (const s of sales) {
      const d = localDay(String(s.completed_at));
      const cur = days.get(d) ?? { count: 0, revenue: 0, items: 0 };
      cur.count += 1;
      cur.revenue += Number(s.total);
      cur.items += Number((items.get(s.id) as { q: number }).q);
      days.set(d, cur);
    }
    return { warehouseId: wh.id, days };
  } finally {
    db.close();
  }
}

/** today-(n-1) .. today, oldest first. */
const lastDays = (n: number) => Array.from({ length: n }, (_, i) => dayKey(addDays(today(), i - (n - 1))));

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/React Router Future Flag|404 \(Not Found\)/.test(msg.text())) errors.push(msg.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function phone(browser: Browser, warehouseId: string) {
  const info = test.info();
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: info.project.use.storageState as string,
    viewport: PHONE,
  });
  const page = await ctx.newPage();
  await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), warehouseId);
  return { ctx, page, errors: watchConsole(page) };
}

async function expectNoSidewaysScroll(page: Page, where: string) {
  const m = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return {
      doc: document.documentElement.scrollWidth,
      vw: document.documentElement.clientWidth,
      main: main.scrollWidth,
      mainClient: main.clientWidth,
    };
  });
  expect(m.doc, `${where}: document scrollWidth ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.vw);
  expect(m.main, `${where}: <main> scrollWidth ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.mainClient);
}

/** Waits until Recharts has finished drawing every curve under root (path, reveal clip and dash stop changing), for evidence shots. */
async function chartsSettled(page: Page, root: string) {
  let prev = "";
  await expect
    .poll(
      async () => {
        const cur = await page
          .locator(`${root} path.recharts-area-curve, ${root} path.recharts-curve, ${root} clipPath rect`)
          .evaluateAll((ps) =>
            ps
              .map((p) => [p.getAttribute("d"), p.getAttribute("width"), p.getAttribute("stroke-dasharray")].join(","))
              .join("|"),
          );
        const same = cur !== "" && cur === prev;
        prev = cur;
        return same;
      },
      { intervals: [400], timeout: 10_000, message: "the charts stopped animating" },
    )
    .toBe(true);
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

/** The 7-day trend read off the chart by hovering each evenly spaced point (see analytics-switch-over.spec.ts). */
async function readTrend(page: Page, days: string[]): Promise<Array<{ day: string; series: string; value: number }>> {
  const n = days.length;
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
      .poll(
        async () => {
          lines = ((await tip.innerText().catch(() => "")) || "").split("\n").map((s) => norm(s)).filter(Boolean);
          return lines[0] ?? "";
        },
        { message: `tooltip of point ${i}`, timeout: 5_000 },
      )
      .toBe(days[i]);
    out.push({ day: lines[0], series: lines[1] ?? "", value: figure(lines[2] ?? "") });
  }
  await page.mouse.move(1, 1);
  return out;
}

test.describe("release demo shop (seeded, backdated, restarted)", () => {
  test.skip(!DEMO_DB, "needs JUSTMART_RELEASE_DEMO_DB (the seeded release demo instance's demo.db)");

  test("2c. /analytics?g=daily&m=metrics/sales&r=30d shows the 30 trading days, each with its own sales, not one spike", async ({
    page,
  }) => {
    const truth = readTruth();
    const month = lastDays(30);
    expect([...truth.days.keys()].sort(), "the backdate spread the sales over the last 30 local days").toEqual(month);
    const total = [...truth.days.values()].reduce((n, d) => n + d.count, 0);
    const busiest = Math.max(...[...truth.days.values()].map((d) => d.count));
    expect(busiest, `no day holds the whole month (${total} sales)`).toBeLessThan(total / 4);

    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), truth.warehouseId);
    // n=50: the whole month on one page (the default page is 25 rows).
    await page.goto(`/analytics?g=daily&m=${SALES}&r=30d&n=50`);
    await expect(page.getByTestId("analytics-shape")).toBeVisible();
    const rows = page.locator('[data-testid="metric-table"] tbody tr[data-row-key]');
    const read = () =>
      rows.evaluateAll((trs) =>
        trs.map((tr) => ({
          key: tr.getAttribute("data-row-key") ?? "",
          cells: [...tr.querySelectorAll("td")].map((td) => (td.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").trim()),
        })),
      );
    // Columns: day, Revenue, COGS, Profit, Sales, Service fee, Discount.
    const want = [...month].reverse().map((d) => ({ key: d, revenue: money(truth.days.get(d)!.revenue), sales: String(truth.days.get(d)!.count) }));
    await expect
      .poll(async () => (await read()).map((r) => ({ key: r.key, revenue: norm(r.cells[1] ?? ""), sales: norm(r.cells[4] ?? "") })), {
        timeout: 15_000,
        message: "one row per trading day, newest first, with that day's revenue and number of sales",
      })
      .toEqual(want);

    // The headline adds up to the month, not to today.
    const headline = page.getByTestId("analytics-headline");
    await expect(headline).toBeVisible();
    await expect
      .poll(async () => norm(await headline.innerText()), { timeout: 15_000 })
      .toContain(money([...truth.days.values()].reduce((n, d) => n + d.revenue, 0)));

    // The graph: one series (an area) over the month. Evidence screenshot for the report.
    await page.getByRole("tab", { name: "Graph" }).click();
    await expect(page.getByTestId("analytics-graphs")).toBeVisible();
    await expect(page.locator('[data-testid="analytics-graphs"] path.recharts-area-curve').first()).toBeVisible();
    await chartsSettled(page, '[data-testid="analytics-graphs"]');
    const shot = test.info().outputPath("release-demo-sales-by-day-graph.png");
    await page.getByTestId("analytics-graphs").screenshot({ path: shot });
    await test.info().attach("Sales by day, last 30 days (graph)", { path: shot, contentType: "image/png" });
    test.info().annotations.push({
      type: "sales per day (oldest first)",
      description: month.map((d) => `${d}:${truth.days.get(d)!.count}`).join(" "),
    });
    expect(fs.existsSync(shot)).toBe(true);
  });

  test("3a. phone (390x844): /analytics has no sideways scroll, a sort select and row blocks; Load more grows the page to n=50 and goes when no page follows", async ({
    browser,
  }) => {
    const truth = readTruth();
    const { ctx, page, errors } = await phone(browser, truth.warehouseId);
    try {
      await page.goto(`/analytics?g=daily&m=${SALES}&r=30d`);
      await expect(page.getByTestId("analytics-shape")).toBeVisible();
      const blocks = page.locator('[data-testid="metric-table-blocks"] > [data-row-key]');
      await expect(blocks).toHaveCount(25);
      await expect(page.getByTestId("metric-table")).toBeHidden();
      await expect(page.getByRole("combobox", { name: "Sort by" })).toBeVisible();
      await expectNoSidewaysScroll(page, "analytics, 25 blocks");
      const keys = () => blocks.evaluateAll((els) => els.map((e) => e.getAttribute("data-row-key")));
      const month = [...lastDays(30)].reverse();
      await expect.poll(keys).toEqual(month.slice(0, 25));

      const more = page.getByRole("button", { name: "Load more" });
      await expect(more).toBeVisible();
      await more.click();
      await expect.poll(() => new URL(page.url()).searchParams.get("n")).toBe("50");
      await expect(blocks).toHaveCount(30);
      await expect.poll(keys).toEqual(month);
      await expect(more).toBeHidden();
      await expectNoSidewaysScroll(page, "analytics, 30 blocks");

      // A block names its day and carries that day's figures (revenue first).
      const today0 = truth.days.get(month[0])!;
      await expect.poll(async () => norm(await blocks.first().innerText())).toContain(money(today0.revenue));
      expect(errors, "no console errors on the phone").toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test("3b. phone (390x844): the Dashboard renders its 7 tiles and the 7-day trend with the backdated days", async ({ browser }) => {
    const truth = readTruth();
    const { ctx, page, errors } = await phone(browser, truth.warehouseId);
    try {
      await page.goto("/");
      await expect(page.getByRole("link", { name: /Profit today/ })).toBeVisible();
      const t0 = truth.days.get(dayKey(today()))!;
      await expect
        .poll(async () => (await tiles(page)).map((t) => t.label))
        .toEqual(["Revenue today", "Profit today", "Sales today", "Items sold today", "Avg basket", "Low stock", "Expiring in 30 days"]);
      await expect.poll(async () => (await tiles(page)).find((t) => t.label === "Revenue today")?.value).toBe(money(t0.revenue));
      await expect.poll(async () => (await tiles(page)).find((t) => t.label === "Sales today")?.value).toBe(String(t0.count));
      await expect.poll(async () => (await tiles(page)).find((t) => t.label === "Items sold today")?.value).toBe(String(t0.items));
      await expectNoSidewaysScroll(page, "dashboard");

      await expect(page.getByText("Last 7 days · revenue")).toBeVisible();
      const week = lastDays(7);
      const trend = await readTrend(page, week);
      expect(trend.map((p) => p.day)).toEqual(week);
      expect(trend.map((p) => p.value), "each day's revenue, not the month piled on today").toEqual(week.map((d) => truth.days.get(d)!.revenue));
      expect(new Set(trend.map((p) => p.series))).toEqual(new Set(["Revenue"]));
      await chartsSettled(page, "main");
      const shot = test.info().outputPath("release-demo-dashboard-phone.png");
      await page.screenshot({ path: shot });
      await test.info().attach("Dashboard on a phone", { path: shot, contentType: "image/png" });
      test.info().annotations.push({ type: "dashboard tiles (phone)", description: JSON.stringify(await tiles(page)) });
      expect(errors, "no console errors on the phone").toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
