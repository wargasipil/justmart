import type { APIRequestContext, Locator, Page } from "@playwright/test";

import {
  createCashier,
  createStockedProduct,
  createWarehouse,
  dayKey,
  marker,
  ownerToken,
  range,
  refund,
  REFUNDS,
  SALES,
  sell,
  summaryOf,
  today,
} from "./_saleReport";
import { READY, readySummary } from "./_stockReport";
import { expect, test } from "./_helpers";

// Card t_53576f5a, scenario 5: a chart whose figures are WHOLE numbers (a count, units, Rupiah) never ticks between
// them. A Counts chart of 0..3 sales used to read 0, 0.75, 1.5, 2.25, 3 (and 0, 0.25, 0.5, 0.75, 1 for one refund):
// a fraction of a sale that cannot exist. Money keeps its compact Rupiah ticks (1.5K is a whole 1.500 Rupiah). A ratio
// would still tick in percent, but no metric in the catalogue has a ratio field (FIELD_STAT_TYPE_RATIO is used by no
// proto field), so that branch is covered by figures.test.ts and the stories only.
//
// Card t_fb4b1c1e, scenarios 4 and 5: a whole-number axis also gets ONE TICK PER WHOLE STEP when its figures are small
// (lib/chartTicks.ts valueTickCount): a maximum of 1 reads exactly 0, 1 and a maximum of 2 exactly 0, 1, 2 (c37b6d1
// stretched both to 0, 1, 2, 3, 4, so one refund reached a quarter of the chart). A wider span (a count above 4, money)
// keeps Recharts' five nice ticks, unchanged: the exact lists below for those are what c37b6d1 drew on the same shop.
//
// The shop is ONE warehouse with small figures on purpose (the old build only shows fractions when the axis maximum is
// small): today, cashier C1 sells 1, cashier C2 sells 3 and one of C2's sales is refunded (restocked). So by day:
// Sales = 3, Refunded sales = 1, Restocked = 1, Ready stock = 1 unit; by cashier: C2 2 sales + 1 refund, C1 1 sale.
// Test 5d has its own warehouse with bigger counts: cashier A sells 4, cashier B sells 3 (Sales = 7 by day).

const T = () => dayKey(today());
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();

type Shop = { wh: string; c1: string; c2: string };

async function shop(request: APIRequestContext): Promise<Shop> {
  const owner = await ownerToken(request);
  const m = marker();
  const wh = await createWarehouse(request, owner, `TK${m}`, `Ticks ${m}`);
  // 4 units: 4 sold, 1 restocked by the refund -> 1 unit ready today.
  const p = await createStockedProduct(request, owner, wh, `TK-${m}-P`, `Ticks ${m} P`, 2_000, 700, 4);
  const c1 = await createCashier(request, owner, `TK${m}A`, [wh]);
  const c2 = await createCashier(request, owner, `TK${m}B`, [wh]);
  await sell(request, c1.token, wh, [{ product: p, qty: 1 }]);
  const r = await sell(request, c2.token, wh, [{ product: p, qty: 1 }]);
  await sell(request, c2.token, wh, [{ product: p, qty: 1 }]);
  await sell(request, c2.token, wh, [{ product: p, qty: 1 }]);
  await refund(request, owner, r.id, true);
  const F = [range(T(), T())];
  await expect
    .poll(
      async () => ({
        sales: (await summaryOf(request, owner, wh, SALES, F)).salesCount,
        refunds: (await summaryOf(request, owner, wh, REFUNDS, F)).refundCount,
        restocked: (await summaryOf(request, owner, wh, REFUNDS, F)).restockedCount,
        units: (await readySummary(request, owner, wh, F)).units,
      }),
      { timeout: 15_000, message: "the shop's sales, refund and stock are folded" },
    )
    .toEqual({ sales: 3, refunds: 1, restocked: 1, units: 1 });
  return { wh, c1: c1.id, c2: c2.id };
}

/** Test 5d's shop: cashier A sells 4, cashier B sells 3, all today, nothing refunded. */
async function bigShop(request: APIRequestContext): Promise<string> {
  const owner = await ownerToken(request);
  const m = marker();
  const wh = await createWarehouse(request, owner, `TL${m}`, `Ticks large ${m}`);
  const p = await createStockedProduct(request, owner, wh, `TL-${m}-P`, `Ticks large ${m} P`, 2_000, 700, 20);
  const a = await createCashier(request, owner, `TL${m}A`, [wh]);
  const b = await createCashier(request, owner, `TL${m}B`, [wh]);
  for (let i = 0; i < 4; i++) await sell(request, a.token, wh, [{ product: p, qty: 1 }]);
  for (let i = 0; i < 3; i++) await sell(request, b.token, wh, [{ product: p, qty: 1 }]);
  await expect
    .poll(async () => (await summaryOf(request, owner, wh, SALES, [range(T(), T())])).salesCount, {
      timeout: 15_000,
      message: "the 7 sales are folded",
    })
    .toBe(7);
  return wh;
}

async function useWarehouse(page: Page, wh: string) {
  await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), wh);
}
async function openGraph(page: Page, query: string): Promise<Locator> {
  await page.goto(`/analytics${query}&v=graph`);
  await expect(page.getByTestId("analytics-shape")).toBeVisible();
  const graphs = page.getByTestId("analytics-graphs");
  await expect(graphs).toBeVisible();
  return graphs;
}
const cardsOf = (graphs: Locator) => graphs.locator(":scope > div");
async function titles(graphs: Locator): Promise<string[]> {
  return cardsOf(graphs).evaluateAll((els) => els.map((el) => el.querySelector("p")?.textContent ?? ""));
}
async function cardTitled(graphs: Locator, title: string): Promise<Locator> {
  await expect.poll(() => titles(graphs), { message: `a chart titled ${title}` }).toContain(title);
  const i = (await titles(graphs)).indexOf(title);
  return cardsOf(graphs).nth(i);
}
/** The value axis's tick labels: Y on a TrendChart (time rows), X on a BarChart (bars run sideways). */
async function valueTicks(card: Locator, axis: "y" | "x"): Promise<string[]> {
  const t = await card.locator(`.recharts-${axis}Axis .recharts-cartesian-axis-tick-value`).allTextContents();
  return t.map(norm);
}
/** en compact tick -> number ("2.5K" -> 2500). */
function tickNumber(label: string): number {
  const mm = label.match(/^(-?[\d,]*\.?\d+)([KMBT]?)$/);
  if (!mm) return NaN;
  const mult = { "": 1, K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[mm[2] as "" | "K" | "M" | "B" | "T"];
  return Number(mm[1].replaceAll(",", "")) * mult;
}

/**
 * The rule for a whole-number axis: every label is a plain integer, no two labels repeat (a rounded 0.5 printing as
 * "1" next to a real 1 would hide a fraction behind the formatter), they rise, the axis starts at 0 and reaches the
 * largest figure drawn. With `exact`, the labels must also be exactly that list (t_fb4b1c1e: one tick per whole step
 * for a small maximum, so a return to an axis stretched to 0..4 is caught).
 */
async function expectWholeAxis(card: Locator, axis: "y" | "x", maxFigure: number, what: string, exact?: string[]) {
  let labels: string[] = [];
  await expect
    .poll(
      async () => {
        labels = await valueTicks(card, axis);
        return labels.length > 0 && Math.max(...labels.map(tickNumber)) >= maxFigure;
      },
      { timeout: 15_000, message: `${what}: the axis is drawn up to ${maxFigure}` },
    )
    .toBe(true);
  if (exact) {
    await expect
      .poll(async () => (labels = await valueTicks(card, axis)), {
        timeout: 10_000,
        message: `${what}: the value axis reads exactly ${JSON.stringify(exact)}`,
      })
      .toEqual(exact);
  }
  test.info().annotations.push({ type: `${what} ticks`, description: JSON.stringify(labels) });
  const nums = labels.map(tickNumber);
  expect(
    labels.filter((l) => !/^\d+$/.test(l)),
    `${what}: every tick is a whole number (labels ${JSON.stringify(labels)})`,
  ).toEqual([]);
  expect(new Set(labels).size, `${what}: no tick label repeats ${JSON.stringify(labels)}`).toBe(labels.length);
  expect([...nums].sort((a, b) => a - b), `${what}: ticks rise`).toEqual(nums);
  expect(nums[0], `${what}: the axis starts at 0`).toBe(0);
  for (let n = 0; n < nums.length; n++) expect(Number.isInteger(nums[n]), `${what}: ${labels[n]} is whole`).toBe(true);
}

/**
 * Money axis: compact Rupiah (no currency sign, "1.5K"), each tick a whole number of Rupiah, at least one in K. Money
 * keeps Recharts' five nice ticks (t_fb4b1c1e scenario 5); with `exact`, the labels must be exactly that list.
 */
async function expectMoneyAxis(card: Locator, axis: "y" | "x", what: string, exact?: string[]) {
  let labels: string[] = [];
  await expect
    .poll(async () => (labels = await valueTicks(card, axis)).some((l) => /K$/.test(l)), {
      timeout: 15_000,
      message: `${what}: money ticks reach thousands`,
    })
    .toBe(true);
  if (exact) {
    await expect
      .poll(async () => (labels = await valueTicks(card, axis)), {
        timeout: 10_000,
        message: `${what}: the money axis reads exactly ${JSON.stringify(exact)}`,
      })
      .toEqual(exact);
  }
  test.info().annotations.push({ type: `${what} ticks`, description: JSON.stringify(labels) });
  expect(labels.length, `${what}: Recharts' five ticks ${JSON.stringify(labels)}`).toBe(5);
  expect(
    labels.filter((l) => !/^\d+(\.\d)?[KMB]?$/.test(l)),
    `${what}: compact Rupiah ticks ${JSON.stringify(labels)}`,
  ).toEqual([]);
  expect(labels.map(tickNumber).every((n) => Number.isInteger(n)), `${what}: whole Rupiah ${JSON.stringify(labels)}`).toBe(true);
  expect(new Set(labels).size, `${what}: no tick label repeats`).toBe(labels.length);
}

test.describe("analytics chart ticks: whole-number figures never tick at a fraction", () => {
  test.describe.configure({ timeout: 120_000 });
  let s: Shop;
  test.beforeAll(async ({ request }) => {
    s = await shop(request);
  });

  test("5a. desktop, Rows = Day: Sales count (0..3) ticks exactly 0, 1, 2, 3; Refunds counts and Ready stock units (max 1) exactly 0, 1; the money charts keep five compact Rupiah ticks", async ({
    page,
  }) => {
    await useWarehouse(page, s.wh);

    let graphs = await openGraph(page, `?g=daily&m=${SALES}&r=30d`);
    test.info().annotations.push({ type: "Sales by day charts", description: JSON.stringify(await titles(graphs)) });
    const salesCount = await cardTitled(graphs, "Sales");
    await expectWholeAxis(salesCount, "y", 3, "Sales by day · Sales", ["0", "1", "2", "3"]);
    await expectMoneyAxis(await cardTitled(graphs, "Money (1/2)"), "y", "Sales by day · Money (1/2)", [
      "0",
      "1.5K",
      "3K",
      "4.5K",
      "6K",
    ]);
    await page.waitForTimeout(1_800);
    await graphs.screenshot({ path: test.info().outputPath("sales-by-day.png") });

    graphs = await openGraph(page, `?g=daily&m=${REFUNDS}&r=30d`);
    await expect.poll(() => titles(graphs)).toEqual(["Counts", "Amount refunded"]);
    const counts = await cardTitled(graphs, "Counts");
    await expectWholeAxis(counts, "y", 1, "Refunds by day · Counts", ["0", "1"]);
    await expectMoneyAxis(await cardTitled(graphs, "Amount refunded"), "y", "Refunds by day · Amount refunded", [
      "0",
      "500",
      "1K",
      "1.5K",
      "2K",
    ]);
    await page.waitForTimeout(1_800);
    await graphs.screenshot({ path: test.info().outputPath("refunds-by-day.png") });

    graphs = await openGraph(page, `?g=daily&m=${READY}&r=30d`);
    const stockTitles = await titles(graphs);
    test.info().annotations.push({ type: "Ready stock by day charts", description: JSON.stringify(stockTitles) });
    // The units chart: the one whose legend names Units.
    let unitsCard: Locator | undefined;
    for (let i = 0; i < stockTitles.length; i++) {
      const legend = (await cardsOf(graphs).nth(i).locator(".recharts-legend-item-text").allTextContents()).join("|");
      if (/Units|unit/i.test(`${stockTitles[i]}|${legend}`) && !/value/i.test(stockTitles[i])) {
        unitsCard = cardsOf(graphs).nth(i);
        break;
      }
    }
    expect(unitsCard, `a units chart among ${JSON.stringify(stockTitles)}`).toBeDefined();
    await expectWholeAxis(unitsCard!, "y", 1, "Ready stock by day · units", ["0", "1"]);
    await page.waitForTimeout(1_800);
    await graphs.screenshot({ path: test.info().outputPath("ready-by-day.png") });
  });

  test("5b. desktop, Rows = Cashier: the Counts bar chart (Sales 2/1, Refunded 1) ticks exactly 0, 1, 2 on its value axis; Money bars keep five compact Rupiah ticks", async ({
    page,
  }) => {
    await useWarehouse(page, s.wh);
    const graphs = await openGraph(page, `?g=user&m=${SALES},${REFUNDS}&r=30d`);
    await expect.poll(() => titles(graphs)).toEqual(["Money (1/2)", "Money (2/2)", "Counts"]);
    const counts = await cardTitled(graphs, "Counts");
    await expect(counts.locator(".recharts-bar")).toHaveCount(3);
    await expectWholeAxis(counts, "x", 2, "by cashier · Counts", ["0", "1", "2"]);
    await expectMoneyAxis(await cardTitled(graphs, "Money (1/2)"), "x", "by cashier · Money (1/2)", [
      "0",
      "1K",
      "2K",
      "3K",
      "4K",
    ]);
    await page.waitForTimeout(1_800);
    await counts.screenshot({ path: test.info().outputPath("cashier-counts.png") });
  });

  test("5c. phone (390px), Rows = Cashier: the Counts bar chart ticks exactly 0, 1, 2 and Refunds by day exactly 0, 1; no sideways scroll", async ({
    browser,
  }) => {
    const info = test.info();
    const ctx = await browser.newContext({
      baseURL: info.project.use.baseURL,
      storageState: info.project.use.storageState as string,
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error" && !/React Router Future Flag/.test(msg.text())) errors.push(msg.text());
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await useWarehouse(page, s.wh);
      const graphs = await openGraph(page, `?g=user&m=${SALES},${REFUNDS}&r=30d`);
      const counts = await cardTitled(graphs, "Counts");
      await counts.scrollIntoViewIfNeeded();
      await expectWholeAxis(counts, "x", 2, "phone, by cashier · Counts", ["0", "1", "2"]);
      const graphsDay = await openGraph(page, `?g=daily&m=${REFUNDS}&r=30d`);
      await expectWholeAxis(await cardTitled(graphsDay, "Counts"), "y", 1, "phone, Refunds by day · Counts", ["0", "1"]);
      const noScroll = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        vw: document.documentElement.clientWidth,
      }));
      expect(noScroll.doc, JSON.stringify(noScroll)).toBeLessThanOrEqual(noScroll.vw);
      // Back to the cashier bars for the evidence shot.
      const g2 = await openGraph(page, `?g=user&m=${SALES},${REFUNDS}&r=30d`);
      const c2 = await cardTitled(g2, "Counts");
      await expectWholeAxis(c2, "x", 2, "phone, by cashier · Counts (again)", ["0", "1", "2"]);
      await c2.scrollIntoViewIfNeeded();
      await page.waitForTimeout(1_800);
      await c2.screenshot({ path: info.outputPath("phone-cashier-counts.png") });
      expect(errors, "no console errors on the phone").toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test("5d. larger counts keep Recharts' five nice ticks: Sales by day (max 7) reads 0, 2, 4, 6, 8 and the cashier Counts bars (max 4) 0, 1, 2, 3, 4; money unchanged", async ({
    page,
    request,
  }) => {
    const wh = await bigShop(request);
    await useWarehouse(page, wh);

    let graphs = await openGraph(page, `?g=daily&m=${SALES}&r=30d`);
    await expectWholeAxis(await cardTitled(graphs, "Sales"), "y", 7, "large, Sales by day · Sales", ["0", "2", "4", "6", "8"]);
    // 7 sales of 2.000: revenue 14K.
    await expectMoneyAxis(await cardTitled(graphs, "Money (1/2)"), "y", "large, Sales by day · Money (1/2)");
    await page.waitForTimeout(1_800);
    await graphs.screenshot({ path: test.info().outputPath("large-sales-by-day.png") });

    graphs = await openGraph(page, `?g=user&m=${SALES},${REFUNDS}&r=30d`);
    await expect.poll(() => titles(graphs)).toEqual(["Money (1/2)", "Money (2/2)", "Counts"]);
    const counts = await cardTitled(graphs, "Counts");
    await expectWholeAxis(counts, "x", 4, "large, by cashier · Counts", ["0", "1", "2", "3", "4"]);
    await expectMoneyAxis(await cardTitled(graphs, "Money (1/2)"), "x", "large, by cashier · Money (1/2)");
    await page.waitForTimeout(1_800);
    await counts.screenshot({ path: test.info().outputPath("large-cashier-counts.png") });
  });
});
