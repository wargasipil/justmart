import type { APIRequestContext, Browser, Page, Request, Response } from "@playwright/test";

import { expect, test } from "./_helpers";
import {
  ITEMS,
  SALES,
  type SaleRec,
  call,
  createCashier,
  createStockedProduct,
  createWarehouse,
  dayKey,
  itemFigures,
  marker,
  ownerToken,
  range,
  refund,
  salesFigures,
  sell,
  summaryOf,
  today,
} from "./_saleReport";

// Tester spec for t_9bfac86a "Dashboard sales tiles follow the Sales metric (refunds on their own day)": the owner's
// decision 4 (2026-12-11). Every sales tile of the OWNER Dashboard (Revenue, Profit, Sales, Items sold, Avg basket)
// reads today's headline of the Sales and Product sales metrics; a refund counts on ITS day on every tile alike.
// The cross-day case (scenario 1) needs a backdated sale: analytics-switch-over.spec.ts 4b (phase-gated).
//
// Every figure is read in a warehouse the test creates, so it is exact whatever else the database holds.

type Lang = "en" | "id";
const L = {
  en: {
    revenue: "Revenue today",
    profit: "Profit today",
    sales: "Sales today",
    items: "Items sold today",
    basket: "Avg basket",
    low: "Low stock",
    exp: "Expiring in 30 days",
    heading: "Business health · today",
    h: { revenue: "Revenue", profit: "Profit", sales: "Sales", units: "Units sold" },
  },
  id: {
    revenue: "Pendapatan hari ini",
    profit: "Laba hari ini",
    sales: "Transaksi hari ini",
    items: "Item terjual hari ini",
    basket: "Rata-rata transaksi",
    low: "Stok menipis",
    exp: "Kedaluwarsa 30 hari",
    heading: "Kesehatan bisnis · hari ini",
    h: { revenue: "Pendapatan", profit: "Laba", sales: "Transaksi", units: "Unit terjual" },
  },
} as const;
const SALES_LINK = "/analytics?g=daily&m=metrics%2Fsales&r=30d";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 720 };

const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const money = (lang: Lang, v: number) =>
  norm(new Intl.NumberFormat(lang, { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(v));

/** Today's figures the tiles are made of. */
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

type Tile = { label: string; value: string; href: string };

/** The five sales tiles as the card defines them (Avg basket = revenue / sales, 0 when sales <= 0). */
function salesTiles(lang: Lang, t: Today): Tile[] {
  const l = L[lang];
  return [
    { label: l.revenue, value: money(lang, t.revenue), href: "/orders" },
    { label: l.profit, value: money(lang, t.profit), href: SALES_LINK },
    { label: l.sales, value: String(t.sales), href: "/orders" },
    { label: l.items, value: String(t.items), href: "/orders" },
    { label: l.basket, value: money(lang, t.sales > 0 ? Math.round(t.revenue / t.sales) : 0), href: "/orders" },
  ];
}

/** Dashboard tiles in DOM order: label (dt), value (dd), link. */
async function tiles(page: Page): Promise<Tile[]> {
  return page.locator("main a:has(dt)").evaluateAll((els) =>
    els.map((a) => ({
      label: (a.querySelector("dt")?.textContent ?? "").trim(),
      value: (a.querySelector("dd")?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim(),
      href: a.getAttribute("href") ?? "",
    })),
  );
}

/** The whole tile list: the five sales tiles, then Low stock and Expiring (labels only: they read other data). */
async function expectDashboard(page: Page, lang: Lang, t: Today, what: string, timeout = 15_000) {
  await expect
    .poll(async () => (await tiles(page)).map((x, i) => (i < 5 ? x : { label: x.label })), { message: what, timeout })
    .toEqual([...salesTiles(lang, t), { label: L[lang].low }, { label: L[lang].exp }]);
}

/** Headline tiles of the analytics report: label, value, caption. */
async function headlineTiles(page: Page): Promise<Array<{ label: string; value: string; caption: string }>> {
  return page
    .getByTestId("analytics-headline")
    .locator("dl")
    .evaluateAll((dls) =>
      dls.map((dl) => {
        const t = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
        const kids = [...dl.children];
        return { label: t(dl.querySelector("dt")), value: t(kids[1]), caption: t(kids[2]) };
      }),
    );
}

/** The report's headline for today: Sales by day + Product sales, r=today; the four figures the tiles must equal. */
async function reportToday(page: Page, lang: Lang) {
  const q = new URLSearchParams({ g: "daily", m: `${SALES},${ITEMS}`, r: "today" });
  await page.goto(`/analytics?${q.toString()}`);
  const h = L[lang].h;
  let got: Record<string, string> = {};
  await expect
    .poll(
      async () => {
        const all = await headlineTiles(page);
        got = Object.fromEntries(all.map((x) => [x.label, x.value]));
        return [h.revenue, h.profit, h.sales, h.units].every((k) => got[k] !== undefined && got[k] !== "—");
      },
      { message: `${lang}: the report headline for today`, timeout: 15_000 },
    )
    .toBe(true);
  return { revenue: got[h.revenue], profit: got[h.profit], sales: got[h.sales], units: got[h.units] };
}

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

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/React Router Future Flag/.test(msg.text())) errors.push(msg.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

/** The OWNER (storage state from global.setup) in a context of its own: a language, a viewport, a warehouse. */
async function ownerContext(browser: Browser, lang: Lang, viewport: { width: number; height: number }, wh: string) {
  const info = test.info();
  const ctx = await browser.newContext({
    baseURL: info.project.use.baseURL,
    storageState: info.project.use.storageState as string,
    viewport,
  });
  const page = await ctx.newPage();
  await page.addInitScript(
    ([w, l]) => {
      localStorage.setItem("justmart_warehouse_id", w);
      localStorage.setItem("justmart_lang", l);
    },
    [wh, lang] as const,
  );
  return { ctx, page, errors: watchConsole(page) };
}

/** Every analytic / snapshot read the page sends from now on. */
function recordReads(page: Page) {
  const calls: Array<{ proc: string; body: Record<string, unknown>; at: number }> = [];
  page.on("request", (req: Request) => {
    const m = req.url().match(/\/api\/([\w.]+\/(?:MetricData|MetricSearch|GetTodaySnapshot))$/);
    if (m) calls.push({ proc: m[1], body: (req.postDataJSON() ?? {}) as Record<string, unknown>, at: Date.now() });
  });
  return calls;
}

const annotate = (type: string, description: string) => test.info().annotations.push({ type, description });

/** To the till through the sidebar (POS sits in the "Order" group). */
async function toTill(page: Page) {
  const side = page.getByRole("complementary");
  const pos = side.getByRole("link", { name: "POS", exact: true });
  if (!(await pos.isVisible())) await side.getByRole("button", { name: "Order", exact: true }).click();
  await pos.click();
}

// =====================================================================================================================
// Probe (informational, JUSTMART_DT_PROBE=1): how long after CompleteSale answers does today's headline carry the sale?
// Since t_165ff409 the Dashboard reads it on opening and, while the answer's as-of is short of the opening (or of the
// second after a sale made in this browser), again every second for at most 15 s (lib/analytics/catchUp.ts); this
// probe measures how long that catch-up has to cover. Its read counts are pinned in dashboard-catch-up.spec.ts.
// =====================================================================================================================

test("probe: fold delay of today's Sales headline after CompleteSale", async ({ request }) => {
  test.skip(!process.env.JUSTMART_DT_PROBE, "needs JUSTMART_DT_PROBE=1");
  test.setTimeout(180_000);
  const token = await ownerToken(request);
  const m = marker();
  const W = await createWarehouse(request, token, `DTP-${m}`, `Dash fold probe ${m}`);
  const p = await createStockedProduct(request, token, W, `DTP-${m}`, `Dash probe ${m}`, 1_000, 400, 500);
  const day = dayKey(today());
  const delays: number[] = [];
  for (let n = 1; n <= Number(process.env.JUSTMART_DT_PROBE_N ?? 20); n++) {
    await sell(request, token, W, [{ product: p, qty: 1 }]);
    const t0 = Date.now();
    for (;;) {
      const s = await summaryOf(request, token, W, SALES, [range(day, day)]);
      if (s.salesCount >= n) break;
      expect(Date.now() - t0, "the fold lands within 30 s").toBeLessThan(30_000);
    }
    delays.push(Date.now() - t0);
    await new Promise((r) => setTimeout(r, Math.floor(Math.random() * 700)));
  }
  const sorted = [...delays].sort((a, b) => a - b);
  annotate("fold delay ms (sorted)", sorted.join(", "));
  annotate("fold delay ms median / max", `${sorted[Math.floor(sorted.length / 2)]} / ${sorted[sorted.length - 1]}`);
});

test.describe("dashboard sales tiles follow the Sales metric (t_9bfac86a)", () => {
  test("2. same day: a sale today then its refund today: every sales tile goes back to what it was before the sale (en + id, desktop + phone)", async ({
    browser,
    page,
    request,
  }) => {
    test.setTimeout(150_000);
    const token = await ownerToken(request);
    const m = marker();
    const W = await createWarehouse(request, token, `DT2-${m}`, `Dash tiles same day ${m}`);
    const p = await createStockedProduct(request, token, W, `DT2-${m}`, `Dash same day ${m}`, 12_500, 7_200, 50);
    const q = await createStockedProduct(request, token, W, `DT2Q-${m}`, `Dash same day Q ${m}`, 3_300, 1_100, 50);

    // A sale that stays: the "before" state is not all zeros.
    const a = await sell(request, token, W, [{ product: p, qty: 2 }], { fee: 1_000 });
    const before = todayOf([{ sale: a }]);
    await waitFold(request, token, W, before);
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), W);
    await page.goto("/");
    await expectDashboard(page, "en", before, "before the sale");
    const beforeList = await tiles(page);

    // The sale: two products, a cart discount.
    const b = await sell(request, token, W, [{ product: p, qty: 3 }, { product: q, qty: 4 }], { cartDiscount: 500 });
    const during = sum(before, todayOf([{ sale: b }]));
    await waitFold(request, token, W, during);
    await page.goto("/");
    await expectDashboard(page, "en", during, "after the sale");

    // Its refund, the same day (restocked).
    await refund(request, token, b.id, true);
    await waitFold(request, token, W, before);
    await page.goto("/");
    await expectDashboard(page, "en", before, "after the same-day refund");
    expect((await tiles(page)).slice(0, 5), "every sales tile is exactly what it read before the sale").toEqual(beforeList.slice(0, 5));
    annotate("same day: tiles before / after the refund", `${JSON.stringify(beforeList.slice(0, 5))} / ${JSON.stringify((await tiles(page)).slice(0, 5))}`);

    // The same in Bahasa and on a phone.
    for (const [lang, vp] of [
      ["id", DESKTOP],
      ["en", PHONE],
      ["id", PHONE],
    ] as const) {
      const o = await ownerContext(browser, lang, vp, W);
      try {
        await o.page.goto("/");
        await expectDashboard(o.page, lang, before, `${lang} ${vp.width}px after the refund`);
        expect(o.errors, `${lang} ${vp.width}px: console`).toEqual([]);
      } finally {
        await o.ctx.close();
      }
    }
  });

  test("3. a sale made at the till, then the Dashboard opened by in-app navigation (no reload): Revenue, Sales and Items (and Profit, Avg basket) show it within 15 s", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const token = await ownerToken(request);
    const m = marker();
    const W = await createWarehouse(request, token, `DT3-${m}`, `Dash tiles till ${m}`);
    const p = await createStockedProduct(request, token, W, `DT3-${m}`, `Dash till ${m}`, 5_000, 2_000, 30);
    const a = await sell(request, token, W, [{ product: p, qty: 2 }]);
    const before = todayOf([{ sale: a }]);
    await waitFold(request, token, W, before);

    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), W);
    await page.goto("/");
    await expectDashboard(page, "en", before, "Dashboard before the till sale");
    await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));
    const reads = recordReads(page);

    // To the till through the sidebar, one unit sold there.
    await toTill(page);
    await page.waitForURL((u) => u.pathname === "/pos");
    const search = page.getByPlaceholder(/search (medicine|product)|cari/i);
    await search.fill(p.sku);
    await page.getByText(p.name).first().click();
    await expect(page.getByText(/^1 items?$/)).toBeVisible();
    await page.getByText(/^Paid$|^Bayar$/).locator("..").getByRole("textbox").fill("5000");
    const completed = page.waitForResponse((r: Response) => r.url().endsWith(".SaleService/CompleteSale"));
    await page.keyboard.press("F8");
    const res = await completed;
    const doneAt = Date.now();
    expect(res.status(), "CompleteSale").toBe(200);
    const receipt = page.getByRole("dialog");
    await expect(receipt).toBeVisible();
    await receipt.getByRole("button", { name: "New sale" }).click();
    await expect(receipt).toBeHidden();
    // JUSTMART_DT_EXIT_DELAY_MS: a slower hand between closing the receipt and leaving the till (default: none).
    const exitDelay = Number(process.env.JUSTMART_DT_EXIT_DELAY_MS ?? 0);
    if (exitDelay > 0) await page.waitForTimeout(exitDelay);

    // What the Dashboard's today headline answers from now on (sales count, as_of), and when.
    const answers: Array<{ ms: number; sales: number; asOf: number }> = [];
    page.on("response", async (r: Response) => {
      if (!r.url().endsWith("SaleAnalyticService/MetricData")) return;
      if ((r.request().postDataJSON() as { groupBy?: string } | null)?.groupBy !== "GROUP_TYPE_SUMMARY") return;
      const j = (await r.json().catch(() => ({}))) as { asOfUnix?: string; metricDatas?: Array<Record<string, { salesCount?: string }>> };
      const first = Object.values(j.metricDatas?.[0] ?? {})[0] ?? {};
      answers.push({ ms: Date.now() - doneAt, sales: Number(first.salesCount ?? 0), asOf: Number(j.asOfUnix ?? 0) });
    });

    // Back to the Dashboard by the till's exit button (in-app).
    await page.getByRole("button", { name: "exit" }).click();
    await page.waitForURL((u) => u.pathname === "/");
    const navAt = Date.now();
    const after = sum(before, { revenue: 5_000, profit: 3_000, sales: 1, items: 1 });
    try {
      await expectDashboard(page, "en", after, "Dashboard after the till sale, no reload");
    } catch (e) {
      // JUSTMART_DT_LINGER=1: on a miss, keep watching another 40 s (past the report's 30 s cache) to see whether the
      // Dashboard ever reads the headline again by itself.
      if (process.env.JUSTMART_DT_LINGER) {
        const t0 = Date.now();
        let caught = false;
        while (Date.now() - t0 < 40_000 && !caught) {
          await page.waitForTimeout(1_000);
          caught = (await tiles(page))[2]?.value === String(after.sales);
        }
        annotate("linger", `after the 15 s poll, ${Math.round((Date.now() - t0) / 1000)} s more: tiles caught up = ${caught}; Sales today reads ${(await tiles(page))[2]?.value}`);
      }
      throw e;
    } finally {
      annotate(
        "till sale -> Dashboard",
        `Dashboard opened ${navAt - doneAt} ms after CompleteSale answered (exit delay ${exitDelay} ms); today-headline answers (ms after CompleteSale, salesCount, asOf - completedAt s): ${JSON.stringify(
          answers.map((x) => [x.ms, x.sales, x.asOf - Math.floor(doneAt / 1000)]),
        )}`,
      );
    }
    expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload), "no page reload").toBe(1);

    const summary = reads.filter((c) => c.proc.endsWith("/MetricData") && c.body.groupBy === "GROUP_TYPE_SUMMARY" && c.at >= navAt - 2_000);
    expect(summary.length, "the Dashboard asked the headline again when it opened").toBeGreaterThanOrEqual(1);
  });

  test("3b. the same, the fold landed before leaving the till: the Dashboard reads the headline again on opening (not the 30 s cache) and shows the sale at once", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const token = await ownerToken(request);
    const m = marker();
    const W = await createWarehouse(request, token, `DT3B-${m}`, `Dash tiles till b ${m}`);
    const p = await createStockedProduct(request, token, W, `DT3B-${m}`, `Dash till b ${m}`, 5_000, 2_000, 30);
    const a = await sell(request, token, W, [{ product: p, qty: 2 }]);
    const before = todayOf([{ sale: a }]);
    await waitFold(request, token, W, before);

    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), W);
    await page.goto("/");
    await expectDashboard(page, "en", before, "Dashboard before the till sale");
    const firstLoad = Date.now();
    await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));
    const reads = recordReads(page);

    await toTill(page);
    await page.waitForURL((u) => u.pathname === "/pos");
    await page.getByPlaceholder(/search (medicine|product)|cari/i).fill(p.sku);
    await page.getByText(p.name).first().click();
    await expect(page.getByText(/^1 items?$/)).toBeVisible();
    await page.getByText(/^Paid$|^Bayar$/).locator("..").getByRole("textbox").fill("5000");
    await page.keyboard.press("F8");
    const receipt = page.getByRole("dialog");
    await expect(receipt).toBeVisible();
    const after = sum(before, { revenue: 5_000, profit: 3_000, sales: 1, items: 1 });
    await waitFold(request, token, W, after);
    await receipt.getByRole("button", { name: "New sale" }).click();
    await page.getByRole("button", { name: "exit" }).click();
    await page.waitForURL((u) => u.pathname === "/");
    const navAt = Date.now();
    expect(navAt - firstLoad, "still inside the report's 30 s cache").toBeLessThan(30_000);
    await expectDashboard(page, "en", after, "Dashboard after the till sale (fold landed)", 5_000);
    expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload), "no page reload").toBe(1);
    const summary = reads.filter((c) => c.proc.endsWith("/MetricData") && c.body.groupBy === "GROUP_TYPE_SUMMARY");
    expect(summary.length, "a SUMMARY read on opening the Dashboard").toBeGreaterThanOrEqual(1);
    expect(reads.filter((c) => c.proc.endsWith("/GetTodaySnapshot")), "the OWNER Dashboard asks no live snapshot").toEqual([]);
    annotate("3b timing", `Dashboard reopened ${navAt - firstLoad} ms after its first load`);
  });

  test("3c. the fold slower than the owner (the Dashboard's first read of today answers before the sale is folded, as on a busy Postgres): the tiles still show the sale within 15 s, without a reload", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const token = await ownerToken(request);
    const m = marker();
    const W = await createWarehouse(request, token, `DT3C-${m}`, `Dash tiles fold lag ${m}`);
    const p = await createStockedProduct(request, token, W, `DT3C-${m}`, `Dash fold lag ${m}`, 5_000, 2_000, 30);
    const a = await sell(request, token, W, [{ product: p, qty: 2 }]);
    const before = todayOf([{ sale: a }]);
    await waitFold(request, token, W, before);

    // The server's own answer to the today headline before the sale: what a read that beats the fold receives.
    let preSale: { status: number; headers: Record<string, string>; body: string } | null = null;
    let lagOnce = false;
    let served = 0;
    await page.route(
      (u) => u.pathname.endsWith("SaleAnalyticService/MetricData"),
      async (route) => {
        const body = route.request().postDataJSON() as { groupBy?: string } | null;
        const res = await route.fetch();
        if (body?.groupBy !== "GROUP_TYPE_SUMMARY") return route.fulfill({ response: res });
        if (!preSale) preSale = { status: res.status(), headers: res.headers(), body: await res.text() };
        if (lagOnce) {
          lagOnce = false;
          served++;
          return route.fulfill({ status: preSale.status, headers: preSale.headers, body: preSale.body });
        }
        return route.fulfill({ response: res });
      },
    );
    await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), W);
    await page.goto("/");
    await expectDashboard(page, "en", before, "Dashboard before the till sale");
    expect(preSale, "captured the pre-sale headline").not.toBeNull();
    await page.evaluate(() => ((window as unknown as { __noReload: number }).__noReload = 1));
    const reads = recordReads(page);

    await toTill(page);
    await page.waitForURL((u) => u.pathname === "/pos");
    await page.getByPlaceholder(/search (medicine|product)|cari/i).fill(p.sku);
    await page.getByText(p.name).first().click();
    await expect(page.getByText(/^1 items?$/)).toBeVisible();
    await page.getByText(/^Paid$|^Bayar$/).locator("..").getByRole("textbox").fill("5000");
    await page.keyboard.press("F8");
    const receipt = page.getByRole("dialog");
    await expect(receipt).toBeVisible();
    const after = sum(before, { revenue: 5_000, profit: 3_000, sales: 1, items: 1 });
    await waitFold(request, token, W, after); // the server has it now; only the Dashboard's first read lags
    await receipt.getByRole("button", { name: "New sale" }).click();
    lagOnce = true;
    await page.getByRole("button", { name: "exit" }).click();
    await page.waitForURL((u) => u.pathname === "/");
    const navAt = Date.now();
    try {
      await expectDashboard(page, "en", after, "Dashboard after a read that beat the fold, no reload");
    } finally {
      const sums = reads.filter((c) => c.proc.endsWith("/MetricData") && c.body.groupBy === "GROUP_TYPE_SUMMARY" && c.at >= navAt - 2_000);
      annotate("3c", `pre-sale answers served: ${served}; today-headline reads after opening the Dashboard: ${sums.length} (at ms ${JSON.stringify(sums.map((c) => c.at - navAt))})`);
    }
    expect(await page.evaluate(() => (window as unknown as { __noReload?: number }).__noReload), "no page reload").toBe(1);
  });

  test("4. the Dashboard tiles equal the report's headline for today (Sales by day r=today: Revenue, Profit, Sales; Product sales: Units sold), en + id, desktop + phone", async ({
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const token = await ownerToken(request);
    const m = marker();
    const W = await createWarehouse(request, token, `DT4-${m}`, `Dash tiles report ${m}`);
    const p = await createStockedProduct(request, token, W, `DT4-${m}`, `Dash report ${m}`, 9_900, 6_100, 60);
    const q = await createStockedProduct(request, token, W, `DT4Q-${m}`, `Dash report Q ${m}`, 21_000, 15_500, 60);
    const cashier = await createCashier(request, token, `DT4${m}`, [W]);

    // Owner and cashier sales, a fee, a line and a cart discount; one sale refunded the same day (not restocked).
    const s1 = await sell(request, token, W, [{ product: p, qty: 3 }], { fee: 2_000 });
    const s2 = await sell(request, cashier.token, W, [{ product: p, qty: 1 }, { product: q, qty: 2 }], {
      lineDiscount: { productId: q.id, amount: 1_500 },
    });
    const s3 = await sell(request, token, W, [{ product: q, qty: 5 }], { cartDiscount: 2_500 });
    const s4 = await sell(request, cashier.token, W, [{ product: p, qty: 7 }]);
    await refund(request, token, s3.id, false);
    const truth = todayOf([{ sale: s1 }, { sale: s2 }, { sale: s4 }]);
    await waitFold(request, token, W, truth);
    annotate("4: today's truth", JSON.stringify(truth));

    for (const lang of ["en", "id"] as const) {
      for (const vp of [DESKTOP, PHONE]) {
        const o = await ownerContext(browser, lang, vp, W);
        try {
          await o.page.goto("/");
          await expectDashboard(o.page, lang, truth, `${lang} ${vp.width}px: Dashboard`);
          const dash = Object.fromEntries((await tiles(o.page)).map((x) => [x.label, x.value]));
          const rep = await reportToday(o.page, lang);
          const l = L[lang];
          expect(
            { revenue: dash[l.revenue], profit: dash[l.profit], sales: dash[l.sales], items: dash[l.items] },
            `${lang} ${vp.width}px: Dashboard tiles = the report's headline for today`,
          ).toEqual({ revenue: rep.revenue, profit: rep.profit, sales: rep.sales, items: rep.units });
          annotate(`4: ${lang} ${vp.width}px Dashboard | report`, `${JSON.stringify(dash)} | ${JSON.stringify(rep)}`);
          expect(o.errors, `${lang} ${vp.width}px: console`).toEqual([]);
        } finally {
          await o.ctx.close();
        }
      }
    }
  });

  test("5. CASHIER My shift is unchanged: still the live snapshot of their own sales (GetTodaySnapshot), no analytic read", async ({
    browser,
    request,
  }) => {
    test.setTimeout(90_000);
    const token = await ownerToken(request);
    const m = marker();
    const W = await createWarehouse(request, token, `DT5-${m}`, `Dash tiles shift ${m}`);
    const p = await createStockedProduct(request, token, W, `DT5-${m}`, `Dash shift ${m}`, 4_000, 1_500, 40);
    const cashier = await createCashier(request, token, `DT5${m}`, [W]);
    const c1 = await sell(request, cashier.token, W, [{ product: p, qty: 2 }]);
    const c2 = await sell(request, cashier.token, W, [{ product: p, qty: 5 }], { fee: 500 });
    const o1 = await sell(request, token, W, [{ product: p, qty: 1 }]); // the owner's: not the cashier's shift
    await refund(request, token, c2.id, true);
    await waitFold(request, token, W, todayOf([{ sale: c1 }, { sale: o1 }]));

    const snap = await call<{ revenue?: string; saleCount?: string; itemsSold?: string; lastSaleUnix?: string }>(
      request,
      cashier.token,
      "pos_iface.v1.SaleService/GetTodaySnapshot",
      { cashierUserId: cashier.id },
      W,
    );
    annotate("5: cashier's GetTodaySnapshot", JSON.stringify(snap));

    const baseURL = test.info().project.use.baseURL as string;
    const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    try {
      const page = await ctx.newPage();
      const errors = watchConsole(page);
      const loginRes = await request.post("/api/user_iface.v1.AuthService/Login", {
        data: { email: cashier.email, password: "Test1234!" },
      });
      const body = (await loginRes.json()) as { accessToken: string; refreshToken: string };
      await page.addInitScript(
        ([a, r, w]) => {
          localStorage.setItem("justmart_access_token", a);
          localStorage.setItem("justmart_refresh_token", r);
          localStorage.setItem("justmart_warehouse_id", w);
          localStorage.setItem("justmart_lang", "en");
        },
        [body.accessToken, body.refreshToken, W] as const,
      );
      const reads = recordReads(page);
      await page.goto("/");
      await expect(page.getByRole("heading", { name: "My shift · today" })).toBeVisible();
      const last = await page.evaluate(
        (ms) => new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(ms).replace(/[\u00a0\u202f]/g, " "),
        c1.completedAt * 1000,
      );
      await expect
        .poll(() => tiles(page), { message: "My shift tiles" })
        .toEqual([
          { label: "My revenue", value: money("en", c1.total), href: "/orders" },
          { label: "My sales", value: "1", href: "/orders" },
          { label: "My items", value: "2", href: "/orders" },
          { label: "My last sale", value: last, href: "/orders" },
        ]);
      expect(Number(snap.revenue ?? 0), "the tiles are the snapshot").toBe(c1.total);
      expect(Number(snap.saleCount ?? 0)).toBe(1);
      expect(Number(snap.itemsSold ?? 0)).toBe(2);
      await page.waitForLoadState("networkidle");
      expect(reads.filter((c) => c.proc.endsWith("/GetTodaySnapshot")).length, "My shift reads the live snapshot").toBeGreaterThanOrEqual(1);
      expect(reads.filter((c) => !c.proc.endsWith("/GetTodaySnapshot")), "My shift reads no analytic metric").toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
