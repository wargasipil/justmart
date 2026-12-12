import type { APIRequestContext, Page, Request, Response } from "@playwright/test";

import { expect, test } from "./_helpers";
import {
  ITEMS,
  SALES,
  type ProductRec,
  type SaleRec,
  createStockedProduct,
  createWarehouse,
  dayKey,
  itemFigures,
  marker,
  metricData,
  ownerToken,
  range,
  salesFigures,
  sell,
  summaryOf,
  today,
} from "./_saleReport";

// Tester spec for t_165ff409 "Dashboard today tiles catch up with the fold". The rule under test
// (frontend/src/lib/analytics/catchUp.ts, wired in queries/analyticReport.ts):
//   - the OWNER Dashboard reads today's headline (one SUMMARY MetricData) and the 7-day trend (one DAILY MetricData)
//     on every opening;
//   - an answer whose as-of is short of the target (the opening's second; after a sale or refund made in THIS
//     browser, the second after it) is read again 1 s later, for at most 15 s after max(opening, that sale);
//   - once the as-of is current nothing is read again;
//   - a sale or refund made in this browser makes every analytic report query stale, so /analytics opened in-app
//     inside its 30 s cache reads again.
// A read that "beats the fold" is made deterministic by routing it to the server's own pre-sale answer (captured on
// the first Dashboard load), as test 3c of dashboard-tiles-metric.spec.ts does.
//
// Every figure is read in a warehouse the test creates, so it is exact whatever else the database holds.

const SALE_METRIC_DATA = "SaleAnalyticService/MetricData";

const L = {
  revenue: "Revenue today",
  profit: "Profit today",
  sales: "Sales today",
  items: "Items sold today",
  basket: "Avg basket",
  low: "Low stock",
  exp: "Expiring in 30 days",
} as const;
const SALES_LINK = "/analytics?g=daily&m=metrics%2Fsales&r=30d";
const REPORT_TODAY = "/analytics?g=daily&m=metrics%2Fsales&r=today";
// What the sidebar's bare Analytics entry opens for a user with no remembered report.
const REPORT_DEFAULT = "/analytics?g=daily&m=metrics%2Fsales&r=30d";

const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const money = (v: number) =>
  norm(new Intl.NumberFormat("en", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v));
const figure = (s: string) => Number(norm(s).replace(/[^\d-]/g, "") || "NaN");
const annotate = (type: string, description: string) => test.info().annotations.push({ type, description });

// ---- today's figures and the Dashboard tiles ----------------------------------------------------------------------

type Today = { revenue: number; profit: number; sales: number; items: number };
function todayOf(parts: Array<{ sale: SaleRec; sign?: number }>): Today {
  const s = salesFigures(parts);
  const i = itemFigures(parts);
  return { revenue: s.revenue, profit: s.profit, sales: s.salesCount, items: i.qtySold };
}
const sum = (a: Today, b: Today): Today => ({
  revenue: a.revenue + b.revenue,
  profit: a.profit + b.profit,
  sales: a.sales + b.sales,
  items: a.items + b.items,
});
/** One unit of p sold at the till. */
const oneUnit = (p: ProductRec): Today => ({ revenue: p.price, profit: p.price - p.cost, sales: 1, items: 1 });

type Tile = { label: string; value: string; href: string };
function salesTiles(t: Today): Tile[] {
  return [
    { label: L.revenue, value: money(t.revenue), href: "/orders" },
    { label: L.profit, value: money(t.profit), href: SALES_LINK },
    { label: L.sales, value: String(t.sales), href: "/orders" },
    { label: L.items, value: String(t.items), href: "/orders" },
    { label: L.basket, value: money(t.sales > 0 ? Math.round(t.revenue / t.sales) : 0), href: "/orders" },
  ];
}
async function tiles(page: Page): Promise<Tile[]> {
  return page.locator("main a:has(dt)").evaluateAll((els) =>
    els.map((a) => ({
      label: (a.querySelector("dt")?.textContent ?? "").trim(),
      value: (a.querySelector("dd")?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim(),
      href: a.getAttribute("href") ?? "",
    })),
  );
}
async function expectDashboard(page: Page, t: Today, what: string, timeout = 15_000) {
  await expect
    .poll(async () => (await tiles(page)).map((x, i) => (i < 5 ? x : { label: x.label })), { message: what, timeout })
    .toEqual([...salesTiles(t), { label: L.low }, { label: L.exp }]);
}

/** The report page's headline tile value for a label (e.g. "Revenue"). */
async function headlineValue(page: Page, label: string): Promise<string | undefined> {
  const all = await page
    .getByTestId("analytics-headline")
    .locator("dl")
    .evaluateAll((dls) =>
      dls.map((dl) => {
        const t = (el: Element | null | undefined) =>
          (el?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
        return { label: t(dl.querySelector("dt")), value: t(dl.children[1]) };
      }),
    )
    .catch(() => []);
  return all.find((x) => x.label === label)?.value;
}

/** Today's point of the Dashboard's 7-day trend, read off the chart: hover the last point, read its tooltip. */
async function todayPoint(page: Page): Promise<{ day: string; value: number }> {
  const axis = page.locator("main .recharts-xAxis .recharts-cartesian-axis-line").first();
  if ((await axis.count()) === 0) return { day: "", value: NaN };
  await page.locator("main .recharts-wrapper").first().scrollIntoViewIfNeeded();
  const box = await axis.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width };
  });
  await page.mouse.move(1, 1);
  await page.mouse.move(box.x + box.width - 1, box.y - 40);
  const tip = page.locator("main .recharts-tooltip-wrapper");
  let lines: string[] = [];
  for (let i = 0; i < 20 && lines.length < 3; i++) {
    lines = ((await tip.innerText().catch(() => "")) || "").split("\n").map(norm).filter(Boolean);
    if (lines.length < 3) await page.waitForTimeout(100);
  }
  return { day: lines[0] ?? "", value: figure(lines[2] ?? "") };
}

// ---- seeding and waiting through the API ---------------------------------------------------------------------------

/** Polls the API until the Sales and Product sales headlines of warehouse wh for today are t (the folds landed). */
async function waitFold(request: APIRequestContext, token: string, wh: string, t: Today) {
  const day = dayKey(today());
  await expect
    .poll(
      async () => {
        const s = await summaryOf(request, token, wh, SALES, [range(day, day)]);
        const i = await summaryOf(request, token, wh, ITEMS, [range(day, day)]);
        return { revenue: s.revenue, profit: s.profit, sales: s.salesCount, items: i.qtySold };
      },
      { message: `the report folded ${JSON.stringify(t)}`, timeout: 30_000 },
    )
    .toEqual(t);
}

/** Polls until the server's as-of has reached the current second: no event is waiting to be folded. */
async function waitAsOfCurrent(request: APIRequestContext, token: string, wh: string) {
  const day = dayKey(today());
  await expect
    .poll(
      async () => {
        const start = Math.floor(Date.now() / 1000);
        const d = await metricData(request, token, wh, { group: "GROUP_TYPE_SUMMARY", filters: [range(day, day)], metrics: [SALES, ITEMS] });
        return d.asOf >= start;
      },
      { message: "every event folded (as-of is now)", timeout: 30_000 },
    )
    .toBe(true);
}

type Shop = { token: string; W: string; p: ProductRec; q: ProductRec; a: SaleRec; b?: SaleRec; before: Today };

/**
 * A warehouse with product p (5,000 / cost 2,000) and q (7,000 / cost 2,500), one sale of 2 × p that stays, and with
 * `withB` a second sale of 1 × q (the one a test refunds). Waits until both are folded.
 */
async function seedShop(request: APIRequestContext, code: string, withB = false): Promise<Shop> {
  const token = await ownerToken(request);
  const m = marker();
  const W = await createWarehouse(request, token, `W${code}-${m}`, `Warehouse ${code} ${m}`);
  const p = await createStockedProduct(request, token, W, `${code}-${m}`, `Catch-up ${code} ${m}`, 5_000, 2_000, 30);
  const q = await createStockedProduct(request, token, W, `${code}Q-${m}`, `Catch-up ${code} Q ${m}`, 7_000, 2_500, 30);
  const a = await sell(request, token, W, [{ product: p, qty: 2 }]);
  const b = withB ? await sell(request, token, W, [{ product: q, qty: 1 }]) : undefined;
  const before = todayOf(b ? [{ sale: a }, { sale: b }] : [{ sale: a }]);
  await waitFold(request, token, W, before);
  return { token, W, p, q, a, b, before };
}

// ---- what the page reads -------------------------------------------------------------------------------------------

type Read = { svc: string; method: string; group: string; at: number };
/** Every analytic / snapshot read the page sends from now on, with the moment it was sent. */
function recordReads(page: Page): Read[] {
  const reads: Read[] = [];
  page.on("request", (req: Request) => {
    const m = req.url().match(/\/api\/([\w.]+)\/(MetricData|MetricSearch|GetTodaySnapshot)$/);
    if (!m) return;
    const body = (req.postDataJSON() ?? {}) as { groupBy?: string };
    reads.push({ svc: m[1], method: m[2], group: String(body.groupBy ?? ""), at: Date.now() });
  });
  return reads;
}
const isToday = (r: Read) => r.method === "MetricData" && r.group === "GROUP_TYPE_SUMMARY";
const isTrend = (r: Read) => r.method === "MetricData" && r.group === "GROUP_TYPE_DAILY";
const since = (reads: Read[], from: number, f: (r: Read) => boolean) => reads.filter((r) => r.at >= from && f(r));
const rel = (reads: Read[], t0: number) => reads.map((r) => r.at - t0);

/** What each Sales MetricData answered (group, sales count of the first metric, as-of), for the annotations. */
function recordAnswers(page: Page) {
  const out: Array<{ at: number; group: string; sales: number; asOf: number }> = [];
  page.on("response", async (r: Response) => {
    if (!r.url().endsWith(SALE_METRIC_DATA)) return;
    const group = String((r.request().postDataJSON() as { groupBy?: string } | null)?.groupBy ?? "");
    const at = Date.now();
    const j = (await r.json().catch(() => ({}))) as { asOfUnix?: string; metricDatas?: Array<Record<string, { salesCount?: string }>> };
    const first = Object.values(j.metricDatas?.[0] ?? {})[0] ?? {};
    out.push({ at, group, sales: Number(first.salesCount ?? NaN), asOf: Number(j.asOfUnix ?? 0) });
  });
  return out;
}

type Canned = { status: number; headers: Record<string, string>; body: string };
type LagMode = "pass" | "once" | "always";
/**
 * Routes the Sales MetricData reads. The first SUMMARY (today) and the first DAILY (trend) answers are kept as the
 * "pre-sale" answers; while a kind's mode is "once" (the next read only) or "always", its reads are answered with that
 * kept answer instead of the server's: a read that beat the fold, as on a busy Postgres.
 */
async function lagRouter(page: Page) {
  const st = {
    pre: { today: null as Canned | null, trend: null as Canned | null },
    mode: { today: "pass" as LagMode, trend: "pass" as LagMode },
    served: { today: 0, trend: 0 },
    /** When each kept answer was handed back (ms): the moment the app's next 1 s delay starts from. */
    servedAt: { today: [] as number[], trend: [] as number[] },
  };
  await page.route(
    (u) => u.pathname.endsWith(SALE_METRIC_DATA),
    async (route) => {
      const g = (route.request().postDataJSON() as { groupBy?: string } | null)?.groupBy;
      const kind = g === "GROUP_TYPE_SUMMARY" ? "today" : g === "GROUP_TYPE_DAILY" ? "trend" : null;
      // A lagging read is answered at once, without asking the server: the cadence measured is then the app's own,
      // not the app's plus a busy server's round trip.
      if (kind && st.mode[kind] !== "pass" && st.pre[kind]) {
        if (st.mode[kind] === "once") st.mode[kind] = "pass";
        st.served[kind]++;
        const c = st.pre[kind]!;
        await route.fulfill({ status: c.status, headers: c.headers, body: c.body });
        st.servedAt[kind].push(Date.now());
        return;
      }
      const res = await route.fetch({ timeout: 30_000 });
      if (!kind) return route.fulfill({ response: res });
      const body = await res.text();
      if (!st.pre[kind]) st.pre[kind] = { status: res.status(), headers: res.headers(), body };
      return route.fulfill({ status: res.status(), headers: res.headers(), body });
    },
  );
  return st;
}

// ---- moving around the app without a reload --------------------------------------------------------------------------

async function markNoReload(page: Page) {
  await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));
}
async function expectNoReload(page: Page) {
  expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload), "no page reload").toBe(1);
}

/** A sidebar link, opening its collapsible group first when it is folded. */
async function sideLink(page: Page, name: string, group?: string) {
  const side = page.getByRole("complementary");
  const link = side.getByRole("link", { name, exact: true });
  if (group && !(await link.isVisible())) await side.getByRole("button", { name: group, exact: true }).click();
  await link.click();
}

/** To the till by the sidebar, one unit of p sold there; returns when CompleteSale answered (ms). */
async function sellAtTill(page: Page, p: ProductRec): Promise<number> {
  await sideLink(page, "POS", "Order");
  await page.waitForURL((u) => u.pathname === "/pos");
  await page.getByPlaceholder(/search (medicine|product)|cari/i).fill(p.sku);
  await page.getByText(p.name).first().click();
  await expect(page.getByText(/^1 items?$/)).toBeVisible({ timeout: 15_000 });
  await page.getByText(/^Paid$|^Bayar$/).locator("..").getByRole("textbox").fill(String(p.price));
  const completed = page.waitForResponse((r: Response) => r.url().endsWith(".SaleService/CompleteSale"), { timeout: 30_000 });
  await page.keyboard.press("F8");
  const res = await completed;
  const doneAt = Date.now();
  expect(res.status(), "CompleteSale").toBe(200);
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
  return doneAt;
}
async function closeReceipt(page: Page) {
  const receipt = page.getByRole("dialog");
  await receipt.getByRole("button", { name: "New sale" }).click();
  await expect(receipt).toBeHidden();
}
async function exitTill(page: Page) {
  await page.getByRole("button", { name: "exit" }).click();
  await page.waitForURL((u) => u.pathname === "/");
}

/**
 * Order history by the sidebar, the order holding product `name`, its Refund (goods back to stock); returns when
 * RefundSale answered (ms).
 */
async function refundInApp(page: Page, name: string, saleId: string): Promise<number> {
  await sideLink(page, "Order history", "Order");
  await page.waitForURL((u) => u.pathname === "/orders");
  await page.getByPlaceholder(/search sale no/i).fill(name);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1, { timeout: 15_000 });
  await row.click();
  await page.waitForURL((u) => u.pathname === `/orders/${saleId}`);
  // The list (with its own "Completed" tab and badges) can still be on screen a moment after the URL changed.
  await expect(page.getByRole("button", { name: "Refund", exact: true })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Refund", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  const refunded = page.waitForResponse((r: Response) => r.url().endsWith(".SaleService/RefundSale"), { timeout: 30_000 });
  await confirm.getByRole("button", { name: "Refund order" }).click();
  const res = await refunded;
  const at = Date.now();
  expect(res.status(), "RefundSale").toBe(200);
  await expect(page.getByText("Order refunded")).toBeVisible();
  return at;
}

/**
 * Waits until the browser's clock is past the second after `ms` (+300 ms): a screen opened from then on has a target
 * (that second) the server's next answer reaches at once, so the read counts below are exact. Opening inside the
 * sale's own second is legal too; it only costs one more read of an answer that is already current.
 */
async function pastTheSecondAfter(page: Page, ms: number) {
  const wait = (Math.floor((ms + 300) / 1000) + 1) * 1000 + 300 - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
}

// =====================================================================================================================

test.describe("Dashboard today tiles catch up with the fold (t_165ff409)", () => {
  test("2. no polling once as-of is current: a plain opening (no sale in this browser) reads today's headline once and the trend once, then nothing for 6 s; an in-app re-opening the same", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU2");
    await waitAsOfCurrent(request, s.token, s.W);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    const reads = recordReads(page);
    const answers = recordAnswers(page);

    const t0 = Date.now();
    await page.goto("/");
    await expectDashboard(page, s.before, "plain opening");
    const lastOf = (from: number) => Math.max(from, ...reads.filter((r) => r.at >= from).map((r) => r.at));
    await page.waitForTimeout(Math.max(0, lastOf(t0) + 6_500 - Date.now()));
    const first = reads.filter((r) => r.at >= t0);
    annotate("2: reads on a plain opening (ms after goto)", JSON.stringify(first.map((r) => [r.svc.split(".").pop(), r.method, r.group, r.at - t0])));
    annotate("2: answers (group, salesCount, asOf - opening s)", JSON.stringify(answers.map((a) => [a.group, a.sales, a.asOf - Math.floor(t0 / 1000)])));
    expect(since(reads, t0, isToday).length, "one today SUMMARY read").toBe(1);
    expect(since(reads, t0, isTrend).length, "one trend DAILY read").toBe(1);
    expect(first.filter((r) => !isToday(r) && !isTrend(r)), "no other analytic read (no search, no live snapshot)").toEqual([]);

    // In-app away and back, no sale made: the same two reads, then quiet.
    await markNoReload(page);
    await sideLink(page, "Order history", "Order");
    await page.waitForURL((u) => u.pathname === "/orders");
    await expect(page.getByPlaceholder(/search sale no/i)).toBeVisible();
    const t1 = Date.now();
    await sideLink(page, "Dashboard");
    await page.waitForURL((u) => u.pathname === "/");
    await expectDashboard(page, s.before, "in-app re-opening");
    await page.waitForTimeout(Math.max(0, lastOf(t1) + 6_500 - Date.now()));
    const second = reads.filter((r) => r.at >= t1);
    annotate("2: reads on an in-app re-opening (ms after the click)", JSON.stringify(second.map((r) => [r.method, r.group, r.at - t1])));
    expect(since(reads, t1, isToday).length, "re-opening: one today SUMMARY read").toBe(1);
    expect(since(reads, t1, isTrend).length, "re-opening: one trend DAILY read (not the 30 s cache)").toBe(1);
    expect(second.filter((r) => !isToday(r) && !isTrend(r))).toEqual([]);
    await expectNoReload(page);
  });

  test("2b. 3c's lag counted: after opening, exactly 2 today SUMMARY reads (the pre-sale answer, then one ~1 s later), then none for 6 s; the trend once", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU2B");
    const lag = await lagRouter(page);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    await page.goto("/");
    await expectDashboard(page, s.before, "before the till sale");
    expect(lag.pre.today, "captured the pre-sale headline").not.toBeNull();
    await markNoReload(page);
    const reads = recordReads(page);
    const answers = recordAnswers(page);

    const doneAt = await sellAtTill(page, s.p);
    const after = sum(s.before, oneUnit(s.p));
    await waitFold(request, s.token, s.W, after); // the server has it; only the Dashboard's first read lags
    await closeReceipt(page);
    await pastTheSecondAfter(page, doneAt);
    lag.mode.today = "once";
    const exitAt = Date.now();
    await exitTill(page);
    await expectDashboard(page, after, "the tiles catch up with the sale");
    const firstTwo = since(reads, exitAt, isToday);
    const last = firstTwo[firstTwo.length - 1]?.at ?? exitAt;
    await page.waitForTimeout(Math.max(0, last + 6_500 - Date.now()));

    const tr = since(reads, exitAt, isToday);
    const trend = since(reads, exitAt, isTrend);
    annotate(
      "2b: reads after leaving the till (ms after the first today read)",
      `today ${JSON.stringify(rel(tr, tr[0]?.at ?? exitAt))}; trend ${JSON.stringify(rel(trend, tr[0]?.at ?? exitAt))}; pre-sale answers served ${lag.served.today}`,
    );
    annotate("2b: answers (ms after CompleteSale, group, salesCount, asOf - sale s)", JSON.stringify(answers.map((a) => [a.at - doneAt, a.group, a.sales, a.asOf - Math.floor(doneAt / 1000)])));
    expect(lag.served.today, "the first today read got the pre-sale answer").toBe(1);
    expect(tr.length, "exactly 2 today SUMMARY reads, then none for 6 s").toBe(2);
    const gap = tr[1].at - tr[0].at;
    expect(gap, "the second read about 1 s after the first").toBeGreaterThanOrEqual(900);
    expect(gap).toBeLessThan(3_500);
    expect(trend.length, "the trend read once (its answer was current)").toBe(1);
    await expectNoReload(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("3. bounded: when the fold never catches up (every today read after the till sale gets the pre-sale answer) the Dashboard reads about once a second, stops by ~16.5 s after opening (14-17 reads), then nothing for 10 s; no console error, no reload", async ({
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const s = await seedShop(request, "CU3");
    const lag = await lagRouter(page);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    await page.goto("/");
    await expectDashboard(page, s.before, "before the till sale");
    await markNoReload(page);
    const reads = recordReads(page);

    const doneAt = await sellAtTill(page, s.p);
    await waitFold(request, s.token, s.W, sum(s.before, oneUnit(s.p)));
    await closeReceipt(page);
    await pastTheSecondAfter(page, doneAt);
    lag.mode.today = "always";
    const exitAt = Date.now();
    await exitTill(page);
    // The only answer it ever gets is the pre-sale one, so that is what it shows (the degraded case, by design).
    await expectDashboard(page, s.before, "the tiles show the only answer they get", 10_000);
    await expect.poll(() => since(reads, exitAt, isToday).length, { message: "the first today read" }).toBeGreaterThanOrEqual(1);
    const t0 = since(reads, exitAt, isToday)[0].at;
    await page.waitForTimeout(Math.max(0, t0 + 27_500 - Date.now()));

    const tr = since(reads, exitAt, isToday);
    const at = rel(tr, t0);
    const gaps = at.slice(1).map((x, i) => x - at[i]);
    // The rule is "read again 1 s after an answer that is behind": the delay from each kept answer to the next read.
    const afterAnswer = tr.slice(1).map((r, i) => r.at - lag.servedAt.today[i]);
    annotate("3: today reads (ms after the first)", JSON.stringify(at));
    annotate("3: gaps (ms)", JSON.stringify(gaps));
    annotate("3: next read after each answer (ms)", JSON.stringify(afterAnswer));
    expect(lag.served.today, "every one of them got the pre-sale answer").toBe(tr.length);
    for (const d of afterAnswer) {
      expect(d, `each read about 1 s after the previous answer: ${JSON.stringify(afterAnswer)}`).toBeGreaterThanOrEqual(900);
      expect(d, `each read about 1 s after the previous answer: ${JSON.stringify(afterAnswer)}`).toBeLessThan(1_600);
    }
    expect(at[at.length - 1], "it kept reading until ~15 s after opening").toBeGreaterThanOrEqual(13_500);
    expect(at[at.length - 1], "the last read by ~16.5 s after opening").toBeLessThanOrEqual(17_000);
    expect(tr.length, "about once a second for 15 s: 14-17 reads").toBeGreaterThanOrEqual(14);
    expect(tr.length).toBeLessThanOrEqual(17);
    expect(Date.now() - tr[tr.length - 1].at, "watched >= 10 s after the last read").toBeGreaterThanOrEqual(10_000);
    expect(since(reads, exitAt, isTrend).length, "the trend read once (its answer was current)").toBe(1);
    expect(since(reads, exitAt, (r) => !isToday(r) && !isTrend(r)), "no other analytic read").toEqual([]);
    await expectDashboard(page, s.before, "still the pre-sale figures after giving up", 1_000);
    await expectNoReload(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("3b. leaving the Dashboard while it catches up stops the reads (none on another page); coming back reads again and, the fold current, shows the sale", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU3B");
    const lag = await lagRouter(page);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    await page.goto("/");
    await expectDashboard(page, s.before, "before the till sale");
    await markNoReload(page);
    const reads = recordReads(page);

    const doneAt = await sellAtTill(page, s.p);
    const after = sum(s.before, oneUnit(s.p));
    await waitFold(request, s.token, s.W, after);
    await closeReceipt(page);
    await pastTheSecondAfter(page, doneAt);
    lag.mode.today = "always";
    const exitAt = Date.now();
    await exitTill(page);
    await expect.poll(() => since(reads, exitAt, isToday).length, { message: "catching up: 3 reads", timeout: 10_000 }).toBeGreaterThanOrEqual(3);

    await sideLink(page, "Order history", "Order");
    await page.waitForURL((u) => u.pathname === "/orders");
    await expect(page.getByPlaceholder(/search sale no/i)).toBeVisible();
    const goneAt = Date.now();
    await page.waitForTimeout(4_000);
    const onOrders = reads.filter((r) => r.at > goneAt);
    annotate("3b: today reads while on the Dashboard (ms after leaving the till)", JSON.stringify(rel(since(reads, exitAt, isToday), exitAt)));
    expect(onOrders, "no analytic read once the Dashboard is gone").toEqual([]);

    lag.mode.today = "pass";
    const backAt = Date.now();
    await sideLink(page, "Dashboard");
    await page.waitForURL((u) => u.pathname === "/");
    await expectDashboard(page, after, "back on the Dashboard, the fold current");
    await page.waitForTimeout(5_000);
    const back = since(reads, backAt, isToday);
    annotate("3b: today reads after coming back (ms)", JSON.stringify(rel(back, backAt)));
    expect(back.length, "one read on coming back, then none (its answer is current)").toBe(1);
    await expectNoReload(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("4. the trend catches up too: the first today read AND the first trend read after the till sale get their pre-sale answers; today's trend point shows the sale within 15 s and equals the Revenue tile", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU4");
    const lag = await lagRouter(page);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    await page.goto("/");
    await expectDashboard(page, s.before, "before the till sale");
    expect(lag.pre.trend, "captured the pre-sale trend").not.toBeNull();
    await expect.poll(async () => todayPoint(page), { message: "today's trend point before the sale" }).toEqual({
      day: dayKey(today()),
      value: s.before.revenue,
    });
    await markNoReload(page);
    const reads = recordReads(page);

    const doneAt = await sellAtTill(page, s.p);
    const after = sum(s.before, oneUnit(s.p));
    await waitFold(request, s.token, s.W, after);
    await closeReceipt(page);
    await pastTheSecondAfter(page, doneAt);
    lag.mode.today = "once";
    lag.mode.trend = "once";
    const exitAt = Date.now();
    await exitTill(page);
    await expect
      .poll(async () => todayPoint(page), { message: "today's trend point shows the sale", timeout: 15_000 })
      .toEqual({ day: dayKey(today()), value: after.revenue });
    const caughtAt = Date.now();
    await expectDashboard(page, after, "the tiles too", 5_000);
    const revenueTile = (await tiles(page)).find((x) => x.label === L.revenue)?.value ?? "";
    expect(figure(revenueTile), "today's trend point equals the Revenue tile").toBe((await todayPoint(page)).value);

    await page.waitForTimeout(4_000);
    const t = since(reads, exitAt, isToday);
    const d = since(reads, exitAt, isTrend);
    annotate("4: reads (ms after leaving the till)", `today ${JSON.stringify(rel(t, exitAt))}; trend ${JSON.stringify(rel(d, exitAt))}; point caught up at ${caughtAt - exitAt} ms; pre-sale answers served today ${lag.served.today}, trend ${lag.served.trend}`);
    expect(lag.served.trend, "the first trend read got the pre-sale answer").toBe(1);
    expect(d.length, "the trend read again once, then not").toBe(2);
    expect(t.length, "today's headline read again once, then not").toBe(2);
    await expectNoReload(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("5a. the report page is marked stale by a till sale in this tab: /analytics (Sales by day, today), the till, Back within 30 s: a new SUMMARY read, the headline shows the sale", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU5A");
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    const reads = recordReads(page);
    await page.goto(REPORT_TODAY);
    await expect.poll(() => headlineValue(page, "Revenue"), { message: "the report before the sale", timeout: 20_000 }).toBe(money(s.before.revenue));
    const firstRead = since(reads, 0, isToday)[0].at;
    await markNoReload(page);

    await sellAtTill(page, s.p);
    const after = sum(s.before, oneUnit(s.p));
    await waitFold(request, s.token, s.W, after);
    await closeReceipt(page);
    const backAt = Date.now();
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.get("r") === "today");
    expect(Date.now() - firstRead, "still inside the report's 30 s cache").toBeLessThan(30_000);
    await expect
      .poll(() => headlineValue(page, "Revenue"), { message: "the report after the till sale", timeout: 10_000 })
      .toBe(money(after.revenue));
    expect(await headlineValue(page, "Sales")).toBe(String(after.sales));
    const again = since(reads, backAt, isToday);
    annotate("5a", `back ${backAt - firstRead} ms after the first read; SUMMARY reads after Back: ${JSON.stringify(rel(again, backAt))}`);
    expect(again.length, "a new SUMMARY read on coming back").toBeGreaterThanOrEqual(1);
    await expectNoReload(page);
  });

  test("5b. the report page is marked stale by a refund at /orders/:id in this tab: the default report, Order history, Refund, the sidebar's Analytics within 30 s: a new SUMMARY read, the headline shows the refund", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU5B", true);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    const reads = recordReads(page);
    await page.goto(REPORT_DEFAULT);
    await expect.poll(() => headlineValue(page, "Revenue"), { message: "the report before the refund", timeout: 20_000 }).toBe(money(s.before.revenue));
    const firstRead = since(reads, 0, isToday)[0].at;
    await markNoReload(page);

    await refundInApp(page, s.q.name, s.b!.id);
    const after = todayOf([{ sale: s.a }]);
    await waitFold(request, s.token, s.W, after);
    const backAt = Date.now();
    await sideLink(page, "Analytics");
    await page.waitForURL((u) => u.pathname === "/analytics");
    expect(Date.now() - firstRead, "still inside the report's 30 s cache").toBeLessThan(30_000);
    await expect
      .poll(() => headlineValue(page, "Revenue"), { message: "the report after the refund", timeout: 10_000 })
      .toBe(money(after.revenue));
    expect(await headlineValue(page, "Sales")).toBe(String(after.sales));
    const again = since(reads, backAt, isToday);
    annotate("5b", `back ${backAt - firstRead} ms after the first read (url ${new URL(page.url()).search}); SUMMARY reads after: ${JSON.stringify(rel(again, backAt))}`);
    expect(again.length, "a new SUMMARY read on coming back").toBeGreaterThanOrEqual(1);
    await expectNoReload(page);
  });

  test("6. a refund made in this browser (OrderDetail Refund), then the Dashboard by the sidebar at once: the tiles show the refund within 15 s (the refund's fold may lag, as on Postgres)", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU6", true);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    await page.goto("/");
    await expectDashboard(page, s.before, "before the refund");
    await markNoReload(page);
    const reads = recordReads(page);
    const answers = recordAnswers(page);

    const refundAt = await refundInApp(page, s.q.name, s.b!.id);
    const navStart = Date.now();
    await sideLink(page, "Dashboard");
    await page.waitForURL((u) => u.pathname === "/");
    const after = todayOf([{ sale: s.a }]);
    try {
      await expectDashboard(page, after, "the Dashboard after the refund, no reload");
    } finally {
      const t = since(reads, navStart, isToday);
      annotate(
        "6",
        `Dashboard opened ${navStart - refundAt} ms after RefundSale answered; today reads ${JSON.stringify(rel(t, refundAt))} ms after the refund; answers (ms after refund, group, salesCount, asOf - refund s): ${JSON.stringify(
          answers.filter((a) => a.at >= navStart).map((a) => [a.at - refundAt, a.group, a.sales, a.asOf - Math.floor(refundAt / 1000)]),
        )}`,
      );
    }
    await expectNoReload(page);
  });

  test("6b. the same with the first today read after the refund given the pre-refund answer (a deterministic lag, both engines): the tiles show the refund within 15 s; 2 today reads, then none", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const s = await seedShop(request, "CU6B", true);
    const lag = await lagRouter(page);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), s.W);
    await page.goto("/");
    await expectDashboard(page, s.before, "before the refund");
    expect(lag.pre.today, "captured the pre-refund headline").not.toBeNull();
    await markNoReload(page);
    const reads = recordReads(page);

    const refundAt = await refundInApp(page, s.q.name, s.b!.id);
    const after = todayOf([{ sale: s.a }]);
    await waitFold(request, s.token, s.W, after);
    await pastTheSecondAfter(page, refundAt);
    lag.mode.today = "once";
    const navStart = Date.now();
    await sideLink(page, "Dashboard");
    await page.waitForURL((u) => u.pathname === "/");
    await expectDashboard(page, after, "the tiles catch up with the refund");
    const t2 = since(reads, navStart, isToday);
    await page.waitForTimeout(Math.max(0, (t2[t2.length - 1]?.at ?? navStart) + 6_500 - Date.now()));
    const t = since(reads, navStart, isToday);
    annotate("6b: today reads (ms after opening)", JSON.stringify(rel(t, navStart)));
    expect(lag.served.today).toBe(1);
    expect(t.length, "2 today reads, then none for 6 s").toBe(2);
    expect(since(reads, navStart, isTrend).length, "the trend once").toBe(1);
    await expectNoReload(page);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});
