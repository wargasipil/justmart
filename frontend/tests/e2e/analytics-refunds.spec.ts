import type { APIRequestContext, Page, Request } from "@playwright/test";

import {
  addDays,
  addStock,
  allPages,
  createCashier,
  createCustomer,
  createStockedProduct,
  createWarehouse,
  customerF,
  dayKey,
  days,
  type Figures,
  ids,
  ITEMS,
  marker,
  me,
  metricData,
  metricSearch,
  mondayOf,
  ownerToken,
  productF,
  range,
  REFUND_FIELDS,
  REFUNDS,
  rowsOf,
  rpc,
  SALES,
  SALES_FIELDS,
  salesFigures,
  type SaleRec,
  sell,
  show,
  sumFigures,
  summaryOf,
  today,
  userF,
  zero,
} from "./_saleReport";
import { expect, test } from "./_helpers";

// Analytics wave 2: the Refunds metric (metrics/sales/refunds, SaleAnalyticService), read from
// sale_refund_daily_reports, which the `sale_report` subscriber keeps on the REFUND's local day. These are the
// scenarios a LIVE server can show (every refund is "now"); the past days, the 00:30 refund and the upgrade backfill
// are in analytics-refunds-history.spec.ts.
//
// Every test opens its own warehouse (the metrics read the caller's active warehouse, X-Warehouse-Id), so its figures
// are exact whatever else the database holds. The page tests run in the default (English) locale unless they say so.

const FOLD_TIMEOUT = 15_000;
const SALE_ANALYTIC = "pos_iface.v1.SaleAnalyticService";

type Refunded = { sale: SaleRec; restocked: boolean };

/** Expected Refunds figures of a set of refunded sales: one each, its total, one more restocked when it was. */
function refundFigures(list: Refunded[]): Figures {
  const out = zero(REFUND_FIELDS);
  for (const { sale, restocked } of list) {
    out.refundCount += 1;
    out.refundAmount += sale.total;
    out.restockedCount += restocked ? 1 : 0;
  }
  return out;
}

function expectFigures(actual: Figures | undefined, expected: Figures, what: string) {
  expect(actual, `${what}: ${show(actual)} vs expected ${show(expected)}`).toEqual(expected);
}

type RefundJson = { sale: { status?: string; refundAmount?: string; refundRestocked?: boolean; refundedAt?: string } };

/** RefundSale as `token`'s user; checks what the sale now records. Returns refunded_at (unix). */
async function refundSale(request: APIRequestContext, token: string, sale: SaleRec, restock: boolean): Promise<number> {
  const r = await rpc(request, token, "pos_iface.v1.SaleService/RefundSale", { saleId: sale.id, reason: "refunds e2e", restock });
  expect(r.code, `RefundSale: ${r.message}`).toBe("ok");
  const s = (r.body as RefundJson).sale;
  expect(s.status).toBe("SALE_STATUS_REFUNDED");
  expect(Number(s.refundAmount ?? 0), "refund_amount = the sale's total").toBe(sale.total);
  expect(Boolean(s.refundRestocked), "refund_restocked as asked").toBe(restock);
  return Number(s.refundedAt ?? 0);
}

/** Wait until the warehouse's Refunds AND Sales headlines over F hold exactly these refunds and sale parts. */
async function waitFor(
  request: APIRequestContext,
  token: string,
  wh: string,
  F: unknown[],
  refunds: Refunded[],
  sales: Array<{ sale: SaleRec; sign?: number }>,
) {
  await expect
    .poll(
      async () => ({
        refunds: await summaryOf(request, token, wh, REFUNDS, F),
        sales: await summaryOf(request, token, wh, SALES, F),
      }),
      { timeout: FOLD_TIMEOUT, message: `the warehouse's ${refunds.length} refund(s) are folded` },
    )
    .toEqual({ refunds: refundFigures(refunds), sales: salesFigures(sales) });
}

/** Sales parts of sales sold today, the refunded ones also taken back today. */
function partsToday(kept: SaleRec[], refunded: SaleRec[]): Array<{ sale: SaleRec; sign?: number }> {
  return [
    ...kept.map((sale) => ({ sale })),
    ...refunded.flatMap((sale) => [{ sale }, { sale, sign: -1 }]),
  ];
}

const T = () => dayKey(today());
const dN = (n: number) => dayKey(addDays(today(), n));

// =====================================================================================================================
// The metric over the API
// =====================================================================================================================

test.describe("analytics refunds: the metric (MetricData / MetricSearch over sale_refund_daily_reports)", () => {
  test("1. a sale completed and refunded today (restock): Refunds today = 1 refund, its total (fee included) as amount, 1 restocked; Sales nets the sale out; asked days around it are zero (3)", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RF1${m}`, `RF today ${m}`);
    const p = await createStockedProduct(request, owner, wh, `RF1-${m}`, `RF Today ${m}`, 4_000, 1_500);
    // 2 x 4.000, cart discount 500, service fee 1.500 → 9.000.
    const back = await sell(request, owner, wh, [{ product: p, qty: 2 }], { fee: 1_500, cartDiscount: 500 });
    expect(back.total).toBe(9_000);
    const kept = await sell(request, owner, wh, [{ product: p, qty: 1 }]);
    await refundSale(request, owner, back, true);

    const F = [range(T(), T())];
    await waitFor(request, owner, wh, F, [{ sale: back, restocked: true }], partsToday([kept], [back]));
    expectFigures(await summaryOf(request, owner, wh, REFUNDS, F), { refundCount: 1, refundAmount: 9_000, restockedCount: 1 }, "Refunds today");
    expectFigures(await summaryOf(request, owner, wh, SALES, F), salesFigures([{ sale: kept }]), "Sales today: the refunded sale nets out");

    // Both metrics in one call: one answer each, in the asked order, each its own oneof case.
    const both = await metricData(request, owner, wh, { group: "GROUP_TYPE_SUMMARY", filters: F, metrics: [REFUNDS, SALES] });
    expect(both.answers.map((a) => a.case)).toEqual(["salesRefundsSummary", "salesSummary"]);
    const byKey = await metricData(request, owner, wh, {
      group: "GROUP_TYPE_DAILY",
      filters: F,
      keys: days(T()),
      metrics: [SALES, REFUNDS],
    });
    expect(byKey.answers.map((a) => a.case)).toEqual(["salesByKey", "salesRefundsByKey"]);
    expectFigures(byKey.answers[1].items![T()], refundFigures([{ sale: back, restocked: true }]), "Refunds DAILY today");

    // The refund's day is the row: asked days before it come back present and all zero (never missing).
    const F3 = [range(dN(-2), T())];
    const d3 = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_DAILY", F3, [dN(-2), dN(-1), T()]);
    expectFigures(d3[dN(-2)], zero(REFUND_FIELDS), `${dN(-2)} (asked, nothing)`);
    expectFigures(d3[dN(-1)], zero(REFUND_FIELDS), `${dN(-1)} (asked, nothing)`);
    expectFigures(d3[T()], refundFigures([{ sale: back, restocked: true }]), "today");
    // Period keys are the period's first day.
    const t0 = today();
    for (const [group, key] of [
      ["GROUP_TYPE_WEEKLY", dayKey(mondayOf(t0))],
      ["GROUP_TYPE_MONTHLY", dayKey(new Date(t0.getFullYear(), t0.getMonth(), 1))],
      ["GROUP_TYPE_YEARLY", dayKey(new Date(t0.getFullYear(), 0, 1))],
    ] as const) {
      const s = await metricSearch(request, owner, wh, { group, filters: F, metric: REFUNDS, field: "refund_count" });
      expect(s.keys, `${group} key`).toEqual([key]);
      const r = await rowsOf(request, owner, wh, REFUNDS, group, F, [key]);
      expectFigures(r[key], refundFigures([{ sale: back, restocked: true }]), `${group} ${key}`);
    }
  });

  test("2. a money-only refund (restock=false) counts in refund_count and refund_amount, not in restocked_count", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RF2${m}`, `RF money only ${m}`);
    const p = await createStockedProduct(request, owner, wh, `RF2-${m}`, `RF Money ${m}`, 2_500, 1_000);
    const money = await sell(request, owner, wh, [{ product: p, qty: 2 }]);
    await refundSale(request, owner, money, false);
    const F = [range(T(), T())];
    await waitFor(request, owner, wh, F, [{ sale: money, restocked: false }], partsToday([], [money]));
    expectFigures(await summaryOf(request, owner, wh, REFUNDS, F), { refundCount: 1, refundAmount: 5_000, restockedCount: 0 }, "money-only");

    // A restocked refund beside it: two refunds, both amounts, one restocked.
    const goods = await sell(request, owner, wh, [{ product: p, qty: 1 }]);
    await refundSale(request, owner, goods, true);
    const both: Refunded[] = [
      { sale: money, restocked: false },
      { sale: goods, restocked: true },
    ];
    await waitFor(request, owner, wh, F, both, partsToday([], [money, goods]));
    expectFigures(await summaryOf(request, owner, wh, REFUNDS, F), { refundCount: 2, refundAmount: 7_500, restockedCount: 1 }, "both");
    const ownerId = await me(request, owner);
    const u = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_USER", F, [ownerId]);
    expectFigures(u[ownerId], refundFigures(both), "the owner's row");
    // Ranked by restocked_count, the owner (1) is still the only row.
    const s = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_USER", filters: F, metric: REFUNDS, field: "restocked_count" });
    expect(s.keys).toEqual([ownerId]);
  });

  test("4. USER is the sale's CASHIER, not who refunded it; CUSTOMER: walk-in refunds are the \"\" row, a customer's on that customer's row; rows add up to the headline", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const ownerId = await me(request, owner);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RF4${m}`, `RF who ${m}`);
    const p = await createStockedProduct(request, owner, wh, `RF4-${m}`, `RF Who ${m}`, 1_000, 400);
    const cashier = await createCashier(request, owner, `RF4${m}`, [wh]);
    const k = await createCustomer(request, owner, `RF4 K ${m}`);

    const a = await sell(request, cashier.token, wh, [{ product: p, qty: 1 }]); // walk-in
    const b = await sell(request, cashier.token, wh, [{ product: p, qty: 2 }], { customerId: k });
    const c = await sell(request, owner, wh, [{ product: p, qty: 3 }]); // walk-in
    const kept = await sell(request, cashier.token, wh, [{ product: p, qty: 4 }]); // the cashier's, not refunded
    expect([a, b, kept].every((s) => s.cashierId === cashier.id)).toBe(true);
    // The OWNER refunds all three (a cashier cannot refund).
    await refundSale(request, owner, a, true);
    await refundSale(request, owner, b, false);
    await refundSale(request, owner, c, true);
    const all: Refunded[] = [
      { sale: a, restocked: true },
      { sale: b, restocked: false },
      { sale: c, restocked: true },
    ];
    const F = [range(T(), T())];
    await waitFor(request, owner, wh, F, all, partsToday([kept], [a, b, c]));
    const head = await summaryOf(request, owner, wh, REFUNDS, F);
    expectFigures(head, { refundCount: 3, refundAmount: 6_000, restockedCount: 2 }, "headline");

    const users = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_USER", F, [cashier.id, ownerId]);
    expectFigures(users[cashier.id], refundFigures([all[0], all[1]]), "the cashier's row: her two sales, refunded by the owner");
    expectFigures(users[ownerId], refundFigures([all[2]]), "the owner's row: only the sale the owner made");
    expectFigures(sumFigures(Object.values(users), REFUND_FIELDS), head, "Σ USER rows = headline");

    const customers = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_CUSTOMER", F, ["", k]);
    expectFigures(customers[""], refundFigures([all[0], all[2]]), 'walk-in "" row');
    expectFigures(customers[k], refundFigures([all[1]]), "the customer's row");
    expectFigures(sumFigures(Object.values(customers), REFUND_FIELDS), head, "Σ CUSTOMER rows = headline");

    const su = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_USER", filters: F, metric: REFUNDS, field: "refund_count" });
    expect(su.keys, "USER keys by refund_count: the cashier (2) before the owner (1)").toEqual([cashier.id, ownerId]);
    const sc = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_CUSTOMER", filters: F, metric: REFUNDS, field: "refund_amount" });
    expect(sc.keys, 'CUSTOMER keys by amount: walk-in (4.000) before K (2.000)').toEqual(["", k]);
    // Sales shares the keys: the same cashier row holds her sales.
    const salesUsers = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_USER", F, [cashier.id, ownerId]);
    expectFigures(salesUsers[cashier.id], salesFigures([{ sale: kept }]), "Sales: the cashier's row nets her refunded sales out");
    expectFigures(salesUsers[ownerId], zero(SALES_FIELDS), "Sales: the owner's row nets to zero");
  });

  test("5. Cashier and Customer filters narrow the figures but keep every asked key; the Product filter and the Product group are refused (InvalidArgument)", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const ownerId = await me(request, owner);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RF5${m}`, `RF filters ${m}`);
    const p = await createStockedProduct(request, owner, wh, `RF5-${m}`, `RF Filter ${m}`, 1_000, 300);
    const cashier = await createCashier(request, owner, `RF5${m}`, [wh]);
    const k = await createCustomer(request, owner, `RF5 K ${m}`);
    const a = await sell(request, cashier.token, wh, [{ product: p, qty: 1 }]);
    const b = await sell(request, cashier.token, wh, [{ product: p, qty: 2 }], { customerId: k });
    const c = await sell(request, owner, wh, [{ product: p, qty: 5 }], { customerId: k });
    await refundSale(request, owner, a, true);
    await refundSale(request, owner, b, false);
    await refundSale(request, owner, c, true);
    const R = { a: { sale: a, restocked: true }, b: { sale: b, restocked: false }, c: { sale: c, restocked: true } };
    const F = [range(dN(-1), T())];
    await waitFor(request, owner, wh, F, [R.a, R.b, R.c], partsToday([], [a, b, c]));

    // Cashier filter.
    const FC = [...F, userF(cashier.id)];
    expectFigures(await summaryOf(request, owner, wh, REFUNDS, FC), refundFigures([R.a, R.b]), "headline, cashier");
    const uC = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_USER", FC, [cashier.id, ownerId]);
    expectFigures(uC[cashier.id], refundFigures([R.a, R.b]), "cashier row, cashier filter");
    expectFigures(uC[ownerId], zero(REFUND_FIELDS), "owner row, cashier filter (asked: present, all zero)");
    const dC = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_DAILY", FC, [dN(-1), T()]);
    expectFigures(dC[dN(-1)], zero(REFUND_FIELDS), "yesterday, cashier filter");
    expectFigures(dC[T()], refundFigures([R.a, R.b]), "today, cashier filter");
    const sC = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_USER", filters: FC, metric: REFUNDS, field: "refund_amount" });
    expect(sC.keys, "a search under the filter lists only keys with refunds in that scope").toEqual([cashier.id]);

    // Customer filter.
    const FK = [...F, customerF(k)];
    expectFigures(await summaryOf(request, owner, wh, REFUNDS, FK), refundFigures([R.b, R.c]), "headline, customer K");
    const cK = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_CUSTOMER", FK, ["", k]);
    expectFigures(cK[""], zero(REFUND_FIELDS), 'walk-in "", customer filter (present, zero)');
    expectFigures(cK[k], refundFigures([R.b, R.c]), "K, customer filter");
    const uK = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_USER", FK, [cashier.id, ownerId]);
    expectFigures(uK[cashier.id], refundFigures([R.b]), "cashier row, customer K");
    expectFigures(uK[ownerId], refundFigures([R.c]), "owner row, customer K");
    // Both filters.
    expectFigures(await summaryOf(request, owner, wh, REFUNDS, [...F, userF(cashier.id), customerF(k)]), refundFigures([R.b]), "cashier + K");
    // Walk-in as a customer filter is not a thing the page sends; an unknown customer narrows to nothing.
    expectFigures(
      await summaryOf(request, owner, wh, REFUNDS, [...F, customerF("00000000-0000-4000-8000-000000000000")]),
      zero(REFUND_FIELDS),
      "an unknown customer",
    );

    // Refused: the Product filter and the Product group (Refunds is not split by product), alone and beside a metric
    // that could read them.
    const refused: Array<{ what: string; proc: string; body: unknown }> = [
      {
        what: "MetricData SUMMARY + product filter",
        proc: "MetricData",
        body: { groupBy: "GROUP_TYPE_SUMMARY", filters: [...F, productF(p.id)], metricIds: [REFUNDS] },
      },
      {
        what: "MetricData PRODUCT group",
        proc: "MetricData",
        body: { groupBy: "GROUP_TYPE_PRODUCT", filters: F, keys: ids(p.id), metricIds: [REFUNDS] },
      },
      {
        what: "MetricData PRODUCT group, Product sales + Refunds",
        proc: "MetricData",
        body: { groupBy: "GROUP_TYPE_PRODUCT", filters: F, keys: ids(p.id), metricIds: [ITEMS, REFUNDS] },
      },
      {
        what: "MetricData DAILY + product filter, Product sales + Refunds",
        proc: "MetricData",
        body: { groupBy: "GROUP_TYPE_DAILY", filters: [...F, productF(p.id)], keys: days(T()), metricIds: [ITEMS, REFUNDS] },
      },
      {
        what: "MetricSearch PRODUCT group",
        proc: "MetricSearch",
        body: {
          groupBy: "GROUP_TYPE_PRODUCT",
          filters: F,
          sort: { metricId: REFUNDS, field: "refund_count", sortType: "SORT_TYPE_DESC" },
          page: { offset: 0, limit: 25 },
        },
      },
      {
        what: "MetricSearch USER + product filter",
        proc: "MetricSearch",
        body: {
          groupBy: "GROUP_TYPE_USER",
          filters: [...F, productF(p.id)],
          sort: { metricId: REFUNDS, field: "refund_amount", sortType: "SORT_TYPE_DESC" },
          page: { offset: 0, limit: 25 },
        },
      },
      {
        what: "MetricData without the required date range",
        proc: "MetricData",
        body: { groupBy: "GROUP_TYPE_SUMMARY", filters: [], metricIds: [REFUNDS] },
      },
    ];
    const got = [];
    for (const r of refused) {
      const res = await rpc(request, owner, `${SALE_ANALYTIC}/${r.proc}`, r.body, wh);
      got.push({ what: r.what, code: res.code });
    }
    expect(got).toEqual(refused.map((r) => ({ what: r.what, code: "invalid_argument" })));
  });

  test("6. ranking: MetricSearch by refund_amount / refund_count / restocked_count, key DESC on ties, has_next paging, no total; only keys with a refund are rows", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RF6${m}`, `RF ranking ${m}`);
    const p = await createStockedProduct(request, owner, wh, `RF6-${m}-P`, `RF Rank ${m} P`, 1_000, 300);
    const q = await createStockedProduct(request, owner, wh, `RF6-${m}-Q`, `RF Rank ${m} Q`, 3_000, 900);
    const c1 = await createCashier(request, owner, `RF6${m}A`, [wh]);
    const c2 = await createCashier(request, owner, `RF6${m}B`, [wh]);
    const c3 = await createCashier(request, owner, `RF6${m}C`, [wh]);
    const c4 = await createCashier(request, owner, `RF6${m}D`, [wh]);
    // c1: two refunds of 1.000 (one restocked) → 2 / 2.000 / 1
    const s1a = await sell(request, c1.token, wh, [{ product: p, qty: 1 }]);
    const s1b = await sell(request, c1.token, wh, [{ product: p, qty: 1 }]);
    // c2: one refund of 3.000, restocked → 1 / 3.000 / 1   (ties c3 on amount and count, c1 on restocked)
    const s2 = await sell(request, c2.token, wh, [{ product: q, qty: 1 }]);
    // c3: one refund of 3.000, money only → 1 / 3.000 / 0  (a row, though it restocked nothing)
    const s3 = await sell(request, c3.token, wh, [{ product: p, qty: 3 }]);
    // c4: a sale, never refunded → not a Refunds row
    const s4 = await sell(request, c4.token, wh, [{ product: q, qty: 2 }]);
    await refundSale(request, owner, s1a, true);
    await refundSale(request, owner, s1b, false);
    await refundSale(request, owner, s2, true);
    await refundSale(request, owner, s3, false);
    const F = [range(T(), T())];
    await waitFor(
      request,
      owner,
      wh,
      F,
      [
        { sale: s1a, restocked: true },
        { sale: s1b, restocked: false },
        { sale: s2, restocked: true },
        { sale: s3, restocked: false },
      ],
      partsToday([s4], [s1a, s1b, s2, s3]),
    );

    const desc = (...k: string[]) => [...k].sort().reverse();
    const search = async (field: string, o: { asc?: boolean; offset?: number; limit?: number } = {}) =>
      metricSearch(request, owner, wh, {
        group: "GROUP_TYPE_USER",
        filters: F,
        metric: REFUNDS,
        field,
        sortType: o.asc ? "SORT_TYPE_ASC" : "SORT_TYPE_DESC",
        offset: o.offset ?? 0,
        limit: o.limit ?? 25,
      });
    const results: Record<string, string[]> = {};
    results.amountDesc = (await search("refund_amount")).keys;
    results.amountAsc = (await search("refund_amount", { asc: true })).keys;
    results.countDesc = (await search("refund_count")).keys;
    results.restockedDesc = (await search("restocked_count")).keys;
    results.restockedAsc = (await search("restocked_count", { asc: true })).keys;
    expect(results).toEqual({
      amountDesc: [...desc(c2.id, c3.id), c1.id],
      amountAsc: [c1.id, ...desc(c2.id, c3.id)],
      countDesc: [c1.id, ...desc(c2.id, c3.id)],
      restockedDesc: [...desc(c1.id, c2.id), c3.id],
      restockedAsc: [c3.id, ...desc(c1.id, c2.id)],
    });
    expect(Object.values(results).flat(), "a cashier with sales but no refund is never a Refunds row").not.toContain(c4.id);
    // Sales, over the same range, does list that cashier.
    expect((await metricSearch(request, owner, wh, { group: "GROUP_TYPE_USER", filters: F, metric: SALES, field: "revenue" })).keys).toEqual([c4.id]);

    // Paging: pages of 1, has_next on all but the last; exactly full; past the end.
    const pages = await allPages(request, owner, wh, { group: "GROUP_TYPE_USER", filters: F, metric: REFUNDS, field: "refund_amount", limit: 1 });
    expect(pages).toEqual(results.amountDesc.map((k) => [k]));
    let pg = await search("refund_amount", { limit: 2 });
    expect([pg.keys, pg.hasNext]).toEqual([results.amountDesc.slice(0, 2), true]);
    pg = await search("refund_amount", { limit: 3 });
    expect([pg.keys, pg.hasNext], "3 keys in a page of 3: nothing follows").toEqual([results.amountDesc, false]);
    pg = await search("refund_amount", { offset: 3, limit: 2 });
    expect([pg.keys, pg.hasNext], "past the end").toEqual([[], false]);
    // No total in the answer.
    expect(Object.keys(pg.r.body).filter((k) => /total/i.test(k)), "MetricSearch carries no total").toEqual([]);
    const first = await search("refund_amount", { limit: 2 });
    expect(Object.keys(first.r.body).sort()).toEqual(["hasNext", "keys"]);

    // The ranked figures are what MetricData says for the same keys.
    const rows = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_USER", F, [c1.id, c2.id, c3.id, c4.id]);
    expect([c1, c2, c3, c4].map((c) => rows[c.id])).toEqual([
      { refundCount: 2, refundAmount: 2_000, restockedCount: 1 },
      { refundCount: 1, refundAmount: 3_000, restockedCount: 1 },
      { refundCount: 1, refundAmount: 3_000, restockedCount: 0 },
      { refundCount: 0, refundAmount: 0, restockedCount: 0 },
    ]);
    // DAILY / CUSTOMER rankings list only the scopes with refunds too.
    expect((await metricSearch(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: [range(dN(-6), T())], metric: REFUNDS, field: "refund_count" })).keys).toEqual([T()]);
    expect((await metricSearch(request, owner, wh, { group: "GROUP_TYPE_CUSTOMER", filters: F, metric: REFUNDS, field: "refund_count" })).keys).toEqual([""]);
  });

  test("7. another warehouse's refunds are not in the active warehouse's figures", async ({ request }) => {
    const owner = await ownerToken(request);
    const ownerId = await me(request, owner);
    const m = marker();
    const whA = await createWarehouse(request, owner, `RF7A${m}`, `RF scope A ${m}`);
    const whB = await createWarehouse(request, owner, `RF7B${m}`, `RF scope B ${m}`);
    const p = await createStockedProduct(request, owner, whA, `RF7-${m}`, `RF Scope ${m}`, 2_000, 800);
    await addStock(request, owner, whB, p.id, `RF7-${m}-B`, 800, 20);
    const F = [range(T(), T())];
    const defaultBefore = await summaryOf(request, owner, "", REFUNDS, F);

    const inA = await sell(request, owner, whA, [{ product: p, qty: 1 }]); // sold in A, kept
    const inB = await sell(request, owner, whB, [{ product: p, qty: 2 }]); // sold in B, refunded
    await refundSale(request, owner, inB, true);
    await waitFor(request, owner, whB, F, [{ sale: inB, restocked: true }], partsToday([], [inB]));
    await waitFor(request, owner, whA, F, [], partsToday([inA], []));

    expectFigures(await summaryOf(request, owner, whA, REFUNDS, F), zero(REFUND_FIELDS), "A (no refund there)");
    expectFigures(await summaryOf(request, owner, whB, REFUNDS, F), refundFigures([{ sale: inB, restocked: true }]), "B");
    const uA = await rowsOf(request, owner, whA, REFUNDS, "GROUP_TYPE_USER", F, [ownerId]);
    expectFigures(uA[ownerId], zero(REFUND_FIELDS), "A, the owner's row (present, zero)");
    expect((await metricSearch(request, owner, whA, { group: "GROUP_TYPE_USER", filters: F, metric: REFUNDS, field: "refund_count" })).keys, "A has no keys").toEqual([]);
    expect((await metricSearch(request, owner, whB, { group: "GROUP_TYPE_USER", filters: F, metric: REFUNDS, field: "refund_count" })).keys).toEqual([ownerId]);
    expectFigures(await summaryOf(request, owner, "", REFUNDS, F), defaultBefore, "the owner's default warehouse did not move");
  });

  test("9. as_of_unix of Refunds: never past a refund not yet folded; about now once it is; the same as Sales' as-of", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RF9${m}`, `RF as of ${m}`);
    const p = await createStockedProduct(request, owner, wh, `RF9-${m}`, `RF AsOf ${m}`, 1_000, 300);
    const F = [range(T(), T())];
    let sawUnfolded = 0;
    for (let i = 1; i <= 4; i++) {
      const sale = await sell(request, owner, wh, [{ product: p, qty: 1 }]);
      const refundedAt = await refundSale(request, owner, sale, i % 2 === 0);
      expect(refundedAt).toBeGreaterThan(0);
      const started = Date.now();
      for (;;) {
        const d = await metricData(request, owner, wh, { group: "GROUP_TYPE_SUMMARY", filters: F, metrics: [REFUNDS] });
        const now = Date.now() / 1000;
        const count = d.answers[0].summary!.refundCount;
        expect(d.asOf, "as_of_unix is set").toBeGreaterThan(0);
        expect(d.asOf, "as_of never past the read").toBeLessThanOrEqual(Math.ceil(now) + 1);
        if (count < i) {
          sawUnfolded++;
          expect(d.asOf, `refund ${i} not folded: as_of ${d.asOf} vs refunded ${refundedAt}`).toBeLessThanOrEqual(refundedAt + 1);
        } else {
          expect(count).toBe(i);
          expect(d.asOf, "folded: as_of at or after the refund").toBeGreaterThanOrEqual(refundedAt);
          expect(now - d.asOf, "folded: as_of is about now").toBeLessThan(3);
          break;
        }
        expect(Date.now() - started, `refund ${i} folds within ${FOLD_TIMEOUT} ms`).toBeLessThan(FOLD_TIMEOUT);
      }
    }
    // One call with both metrics carries one as_of, and Sales alone answers the same report's as_of.
    const both = await metricData(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: F, keys: days(T()), metrics: [SALES, REFUNDS] });
    const salesOnly = await metricData(request, owner, wh, { group: "GROUP_TYPE_SUMMARY", filters: F, metrics: [SALES] });
    expect(Math.abs(both.asOf - salesOnly.asOf), "Sales and Refunds share the sale report's as_of").toBeLessThanOrEqual(1);
    expect(Date.now() / 1000 - both.asOf).toBeLessThan(3);
    test.info().annotations.push({ type: "as_of", description: `reads before the fold: ${sawUnfolded}` });
  });
});

// =====================================================================================================================
// The report page
// =====================================================================================================================

type Kind = "money" | "count";
type FieldSpec = { name: string; json: string; label: string; kind: Kind };
const FS = (name: string, json: string, label: string, kind: Kind): FieldSpec => ({ name, json, label, kind });
const FIELDS: Record<string, FieldSpec[]> = {
  [SALES]: [
    FS("revenue", "revenue", "Revenue", "money"),
    FS("cogs", "cogs", "COGS", "money"),
    FS("profit", "profit", "Profit", "money"),
    FS("sales_count", "salesCount", "Sales", "count"),
    FS("service_fee", "serviceFee", "Service fee", "money"),
    FS("discount", "discount", "Discount", "money"),
  ],
  [REFUNDS]: [
    FS("refund_count", "refundCount", "Refunded sales", "count"),
    FS("refund_amount", "refundAmount", "Amount refunded", "money"),
    FS("restocked_count", "restockedCount", "Restocked refunds", "count"),
  ],
};
const MONEY = new Intl.NumberFormat("en-US", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const DAY_FMT = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const fmt = (kind: Kind, v: number) => norm(kind === "money" ? MONEY.format(v) : WHOLE.format(v));
const dayLabel = (key: string) => {
  const [y, mo, d] = key.split("-").map(Number);
  return DAY_FMT.format(new Date(y, mo - 1, d));
};
const slug = (metric: string) => metric.replaceAll("/", "-");

type DomRow = { key: string; label: string; cells: string[] };
type Tile = { label: string; value: string; caption: string };

async function useWarehouse(page: Page, wh: string) {
  await page.addInitScript((w) => localStorage.setItem("justmart_warehouse_id", w), wh);
}
async function openReport(page: Page, query: string) {
  await page.goto(`/analytics${query}`);
  await expect(page.getByTestId("analytics-shape")).toBeVisible();
}
const params = (page: Page) => Object.fromEntries(new URL(page.url()).searchParams.entries());
const chip = (page: Page, metric: string) => page.getByTestId(`analytics-chip-${slug(metric)}`);
const rowsCombo = (page: Page) => page.getByRole("combobox", { name: "Rows", exact: true });
async function pickRows(page: Page, label: string) {
  await rowsCombo(page).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}
async function readRows(page: Page): Promise<DomRow[]> {
  return page.locator('[data-testid="metric-table"] tbody tr[data-row-key]').evaluateAll((trs) =>
    trs.map((tr) => {
      const cells = [...tr.querySelectorAll("td")].map((td) =>
        (td.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim(),
      );
      return { key: tr.getAttribute("data-row-key") ?? "", label: cells[0] ?? "", cells: cells.slice(1) };
    }),
  );
}
async function readTiles(page: Page): Promise<Tile[]> {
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
async function tilesWhenLoaded(page: Page, n: number): Promise<Tile[]> {
  await expect(page.getByTestId("analytics-headline").locator("dl")).toHaveCount(n);
  await expect.poll(async () => (await readTiles(page)).filter((t) => t.value === "—").length, { timeout: 15_000 }).toBe(0);
  return readTiles(page);
}
/** Expected tiles of a metric's summary, as the page prints them. */
function tilesOf(metric: string, summary: Figures, caption: string): Tile[] {
  return FIELDS[metric].map((f) => ({ label: f.label, value: fmt(f.kind, summary[f.json]), caption }));
}
function cellsOf(metrics: string[], figures: Record<string, Figures | undefined>): string[] {
  return metrics.flatMap((m) => FIELDS[m].map((f) => fmt(f.kind, figures[m]?.[f.json] ?? NaN)));
}

/** Records every analytic RPC the page sends (to prove a refused shape is never asked). */
function recordAnalytic(page: Page): Array<{ method: string; body: Record<string, unknown> }> {
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  page.on("request", (req: Request) => {
    const mm = req.url().match(/\/api\/pos_iface\.v1\.SaleAnalyticService\/(\w+)$/);
    if (mm) calls.push({ method: mm[1], body: (req.postDataJSON() ?? {}) as Record<string, unknown> });
  });
  return calls;
}

type Shop = {
  wh: string;
  ownerId: string;
  c1: { id: string; name: string };
  c2: { id: string; name: string };
  k: { id: string; name: string };
  productId: string;
  refunds: Refunded[];
  sales: Record<string, SaleRec>;
};

/** One shop for the page tests: C1 sells 2 (one refunded, restock), C2 sells 2 (one, to K, refunded money only), the owner sells 1. */
async function pageShop(request: APIRequestContext): Promise<Shop> {
  const owner = await ownerToken(request);
  const ownerId = await me(request, owner);
  const m = marker();
  const wh = await createWarehouse(request, owner, `RFP${m}`, `RF page ${m}`);
  const p = await createStockedProduct(request, owner, wh, `RFP-${m}-P`, `RF Page ${m} P`, 2_000, 700);
  const q = await createStockedProduct(request, owner, wh, `RFP-${m}-Q`, `RF Page ${m} Q`, 5_000, 2_000);
  const c1 = await createCashier(request, owner, `RFP${m}A`, [wh]);
  const c2 = await createCashier(request, owner, `RFP${m}B`, [wh]);
  const kName = `RF Page K ${m}`;
  const k = await createCustomer(request, owner, kName);
  const s1 = await sell(request, c1.token, wh, [{ product: p, qty: 2 }]); // 4.000, refunded (restock)
  const s2 = await sell(request, c1.token, wh, [{ product: p, qty: 1 }]); // 2.000, kept
  const s3 = await sell(request, c2.token, wh, [{ product: q, qty: 1 }], { customerId: k }); // 5.000, refunded (money)
  const s4 = await sell(request, c2.token, wh, [{ product: p, qty: 1 }]); // 2.000, kept
  const s5 = await sell(request, owner, wh, [{ product: q, qty: 2 }]); // 10.000, kept
  await refundSale(request, owner, s1, true);
  await refundSale(request, owner, s3, false);
  const refunds = [
    { sale: s1, restocked: true },
    { sale: s3, restocked: false },
  ];
  await waitFor(request, owner, wh, [range(T(), T())], refunds, partsToday([s2, s4, s5], [s1, s3]));
  return {
    wh,
    ownerId,
    c1: { id: c1.id, name: `SR Cashier RFP${m}A` },
    c2: { id: c2.id, name: `SR Cashier RFP${m}B` },
    k: { id: k, name: kName },
    productId: p.id,
    refunds,
    sales: { s1, s2, s3, s4, s5 },
  };
}

test.describe("analytics refunds: the report page", () => {
  test.describe.configure({ timeout: 120_000 });
  let shop: Shop;
  test.beforeAll(async ({ request }) => {
    shop = await pageShop(request);
  });
  const range30 = () => [range(dN(-29), T())];

  test("10a. the picker lists Refunds under Sales (not under Stock); ticking it adds a Refunds chip", async ({ page }) => {
    await useWarehouse(page, shop.wh);
    await openReport(page, `?g=daily&m=${SALES}&r=30d`);
    await page.getByTestId("analytics-add-metric").click();
    const menu = page.getByTestId("analytics-metric-menu");
    await expect(menu).toBeVisible();
    await menu.getByRole("button", { name: "Sales", exact: true }).click();
    await expect(menu.getByTestId(`analytics-metric-${slug(REFUNDS)}`)).toBeVisible();
    await expect(menu.getByTestId(`analytics-metric-${slug(REFUNDS)}`)).toContainText("Refunds");
    await expect(menu.getByRole("checkbox", { name: /Refunds/ })).toBeEnabled();
    await expect(menu.getByRole("checkbox", { name: /Refunds/ })).not.toBeChecked();
    const salesItems = await menu.getByRole("checkbox").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? (e.closest("label")?.textContent ?? "").trim()));
    test.info().annotations.push({ type: "Sales category", description: JSON.stringify(salesItems) });
    await menu.getByRole("button", { name: "Stock", exact: true }).click();
    await expect(menu.getByRole("checkbox", { name: /Ready stock/ })).toBeVisible();
    await expect(menu.getByRole("checkbox", { name: /Refunds/ }), "Refunds is not a Stock metric").toHaveCount(0);
    await menu.getByRole("button", { name: "Sales", exact: true }).click();
    await menu.getByTestId(`analytics-metric-${slug(REFUNDS)}`).click();
    await menu.getByRole("button", { name: "Done", exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(chip(page, REFUNDS)).toContainText("Refunds");
    await expect.poll(() => params(page).m).toBe(`${SALES},${REFUNDS}`);
  });

  test("10b. Sales + Refunds by cashier: the shared Cashier and Customer filters; headline tiles for the three Refunds fields (money formatted, counts plain); rows and cells; sorting by a Refunds field ranks by Refunds", async ({
    page,
    request,
  }) => {
    const owner = await ownerToken(request);
    await useWarehouse(page, shop.wh);
    await openReport(page, `?g=user&m=${SALES},${REFUNDS}&r=30d`);
    const filters = page.getByTestId("analytics-filters");
    await expect(filters.getByRole("combobox", { name: "Cashier", exact: true })).toBeVisible();
    await expect(filters.getByRole("combobox", { name: "Customer", exact: true })).toBeVisible();
    await expect(filters.getByRole("combobox").filter({ visible: true }), "two shared filters, no Product").toHaveCount(2);

    // Headline: 6 Sales tiles + 3 Refunds tiles, each captioned by its metric.
    const tiles = await tilesWhenLoaded(page, 9);
    const sumSales = await summaryOf(request, owner, shop.wh, SALES, range30());
    const sumRefunds = await summaryOf(request, owner, shop.wh, REFUNDS, range30());
    expectFigures(sumRefunds, refundFigures(shop.refunds), "API Refunds headline vs the refunds made");
    expect(tiles).toEqual([...tilesOf(SALES, sumSales, "Sales"), ...tilesOf(REFUNDS, sumRefunds, "Refunds")]);
    const refundTiles = tiles.slice(6);
    expect(refundTiles.map((t) => t.value), "counts plain, money in IDR").toEqual(["2", fmt("money", 9_000), "1"]);
    expect(refundTiles[1].value).toMatch(/^IDR\s9,000$/);

    // The column groups name each metric (an id group's key header spans both header rows).
    const groupRow = page.locator('[data-testid="metric-table"] thead tr').first();
    await expect(groupRow.locator("th")).toHaveText(["Cashier", "Sales", "Refunds"]);
    await expect(groupRow.locator("th").nth(2)).toHaveAttribute("colspan", "3");
    await expect(page.locator('[data-testid="metric-table"] thead tr').nth(1).locator("th")).toHaveText([
      ...FIELDS[SALES].map((f) => f.label),
      ...FIELDS[REFUNDS].map((f) => f.label),
    ]);

    // Default ranking is Sales revenue: rows are the cashiers with Sales; each row's Refunds cells are its own.
    const salesKeys = (await metricSearch(request, owner, shop.wh, { group: "GROUP_TYPE_USER", filters: range30(), metric: SALES, field: "revenue" })).keys;
    let rows: DomRow[] = [];
    await expect.poll(async () => (rows = await readRows(page)).map((r) => r.key), { timeout: 15_000 }).toEqual(salesKeys);
    const names = new Map([
      [shop.c1.id, shop.c1.name],
      [shop.c2.id, shop.c2.name],
    ]);
    const cellsFor = async (keys: string[]) => {
      const s = await rowsOf(request, owner, shop.wh, SALES, "GROUP_TYPE_USER", range30(), keys);
      const r = await rowsOf(request, owner, shop.wh, REFUNDS, "GROUP_TYPE_USER", range30(), keys);
      return Object.fromEntries(keys.map((k) => [k, cellsOf([SALES, REFUNDS], { [SALES]: s[k], [REFUNDS]: r[k] })]));
    };
    let want = await cellsFor(salesKeys);
    expect(Object.fromEntries(rows.map((r) => [r.key, r.cells]))).toEqual(want);

    // Sorting by Amount refunded ranks by Refunds: only the cashiers with refunds, C2 (5.000) above C1 (4.000).
    const header = page.getByRole("columnheader", { name: "Amount refunded" });
    await header.click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await expect.poll(() => params(page).s).toBe(`${REFUNDS}:refund_amount:desc`);
    await expect(page.getByTestId("analytics-rows-line")).toHaveText(
      "Rows are the cashiers with Refunds in the range, by Amount refunded, largest first.",
    );
    const refundKeys = (await metricSearch(request, owner, shop.wh, { group: "GROUP_TYPE_USER", filters: range30(), metric: REFUNDS, field: "refund_amount" })).keys;
    expect(refundKeys).toEqual([shop.c2.id, shop.c1.id]);
    await expect.poll(async () => (rows = await readRows(page)).map((r) => r.key), { timeout: 15_000 }).toEqual(refundKeys);
    await expect.poll(async () => (await readRows(page)).map((r) => r.label)).toEqual(refundKeys.map((k) => names.get(k)));
    want = await cellsFor(refundKeys);
    expect(Object.fromEntries((await readRows(page)).map((r) => [r.key, r.cells]))).toEqual(want);
    expect((await readTiles(page))[0].label, "the sorted field's tile leads").toBe("Amount refunded");

    // The Cashier filter narrows both metrics.
    const cashier = filters.getByRole("combobox", { name: "Cashier", exact: true });
    await cashier.click();
    await cashier.fill(shop.c1.name);
    await page.getByRole("option", { name: shop.c1.name }).click();
    await expect.poll(() => params(page).user).toBe(shop.c1.id);
    const fC1 = [...range30(), userF(shop.c1.id)];
    const c1Refunds = await summaryOf(request, owner, shop.wh, REFUNDS, fC1);
    expectFigures(c1Refunds, refundFigures([shop.refunds[0]]), "API, cashier C1");
    const c1Sales = await summaryOf(request, owner, shop.wh, SALES, fC1);
    await expect
      .poll(async () => (await readTiles(page)).map((t) => `${t.caption}:${t.label}=${t.value}`).sort())
      .toEqual([...tilesOf(SALES, c1Sales, "Sales"), ...tilesOf(REFUNDS, c1Refunds, "Refunds")].map((t) => `${t.caption}:${t.label}=${t.value}`).sort());
    await cashier.press("Escape");

    // The Customer filter, on a fresh link: K's refund only (C2's money-only refund).
    await openReport(page, `?g=user&m=${SALES},${REFUNDS}&r=30d&customer=${shop.k.id}`);
    const fK = [...range30(), customerF(shop.k.id)];
    const kRefunds = await summaryOf(request, owner, shop.wh, REFUNDS, fK);
    expectFigures(kRefunds, refundFigures([shop.refunds[1]]), "API, customer K");
    await expect
      .poll(async () => (await readTiles(page)).filter((t) => t.caption === "Refunds").map((t) => t.value))
      .toEqual(tilesOf(REFUNDS, kRefunds, "Refunds").map((t) => t.value));
  });

  test("10c. graph: by cashier, money and counts are separate charts (Money 1/2, 2/2, Counts); Refunds alone by day draws Counts and Amount refunded apart, oldest first", async ({
    page,
  }) => {
    await useWarehouse(page, shop.wh);
    await openReport(page, `?g=user&m=${SALES},${REFUNDS}&r=30d&v=graph`);
    const graphs = page.getByTestId("analytics-graphs");
    await expect(graphs).toBeVisible();
    const cards = graphs.locator(":scope > div");
    const titles = () => cards.evaluateAll((els) => els.map((el) => el.querySelector("p")?.textContent ?? ""));
    await expect.poll(titles).toEqual(["Money (1/2)", "Money (2/2)", "Counts"]);
    const legend = async (i: number) => cards.nth(i).locator(".recharts-legend-item-text").allTextContents();
    await expect.poll(() => legend(0)).toEqual(["Sales · Revenue", "Sales · COGS", "Sales · Profit", "Sales · Service fee"]);
    await expect.poll(() => legend(1)).toEqual(["Sales · Discount", "Refunds · Amount refunded"]);
    await expect.poll(() => legend(2)).toEqual(["Sales · Sales", "Refunds · Refunded sales", "Refunds · Restocked refunds"]);
    await expect(graphs.locator(".recharts-area"), "a cashier table draws bars, not lines").toHaveCount(0);
    await expect(cards.nth(2).locator(".recharts-bar")).toHaveCount(3);
    await cards.nth(1).screenshot({ path: test.info().outputPath("cashier-money-2.png") });
    await cards.nth(2).screenshot({ path: test.info().outputPath("cashier-counts.png") });

    // Refunds alone, by day: Counts (two lines) and Amount refunded (one filled area); x oldest → today.
    await openReport(page, `?g=daily&m=${REFUNDS}&r=30d&v=graph`);
    await expect.poll(titles).toEqual(["Counts", "Amount refunded"]);
    await expect(cards.nth(0).locator(".recharts-area")).toHaveCount(2);
    await expect.poll(() => legend(0)).toEqual(["Refunded sales", "Restocked refunds"]);
    await expect(cards.nth(1).locator(".recharts-area")).toHaveCount(1);
    await expect(cards.nth(1).locator(".recharts-area path.recharts-area-area")).toHaveAttribute("fill", /^url\(#/);
    const xTicks = await cards.nth(1).locator(".recharts-xAxis .recharts-cartesian-axis-tick-value").allTextContents();
    expect(xTicks[xTicks.length - 1], "the last point is today").toBe(dayLabel(T()));
    // The money chart's y ticks are money, the counts chart's are plain numbers.
    const yMoney = await cards.nth(1).locator(".recharts-yAxis .recharts-cartesian-axis-tick-value").allTextContents();
    const yCount = await cards.nth(0).locator(".recharts-yAxis .recharts-cartesian-axis-tick-value").allTextContents();
    test.info().annotations.push({ type: "y ticks", description: `money ${JSON.stringify(yMoney)} counts ${JSON.stringify(yCount)}` });
    expect(yCount.every((t) => /^[\d,.]+$/.test(norm(t))), `count ticks plain: ${yCount}`).toBe(true);
    expect(yMoney.some((t) => /\d/.test(t)) && yMoney.join(" ") !== yCount.join(" ")).toBe(true);
    await page.waitForTimeout(1_200);
    await graphs.screenshot({ path: test.info().outputPath("refunds-by-day-graph.png") });
  });

  test("10d. phone (390px): Refunds by day are blocks with the three figures; Load more; the sort select offers the Refunds fields; no sideways scroll", async ({
    browser,
    request,
  }) => {
    const owner = await ownerToken(request);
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
      await useWarehouse(page, shop.wh);
      await openReport(page, `?g=daily&m=${REFUNDS}&r=30d`);
      const blocks = page.locator('[data-testid="metric-table-blocks"] > [data-row-key]');
      await expect(blocks).toHaveCount(25);
      await expect(page.getByTestId("metric-table")).toBeHidden();
      await expect.poll(async () => norm(await blocks.first().innerText())).toContain(dayLabel(T()));
      const lines = async (i: number) =>
        blocks.nth(i).locator(":scope > div > div").evaluateAll((els) =>
          els.map((el) => [...el.children].map((c) => (c.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").trim())),
        );
      const todayFig = refundFigures(shop.refunds);
      await expect.poll(() => lines(0)).toEqual(FIELDS[REFUNDS].map((f) => [f.label, fmt(f.kind, todayFig[f.json])]));
      await expect.poll(() => lines(1)).toEqual(FIELDS[REFUNDS].map((f) => [f.label, fmt(f.kind, 0)]));
      const more = page.getByRole("button", { name: "Load more" });
      await expect(more).toBeVisible();
      await more.click();
      await expect(blocks).toHaveCount(30);
      await expect(more).toBeHidden();
      const noScroll = await page.evaluate(() => ({
        doc: document.documentElement.scrollWidth,
        vw: document.documentElement.clientWidth,
      }));
      expect(noScroll.doc, JSON.stringify(noScroll)).toBeLessThanOrEqual(noScroll.vw);

      const sortBy = page.getByRole("combobox", { name: "Sort by" });
      await sortBy.click();
      await page.getByRole("option", { name: "Amount refunded · largest first" }).click();
      await expect.poll(() => params(page).s).toBe(`${REFUNDS}:refund_amount:desc`);
      const ranked = await metricSearch(request, owner, shop.wh, {
        group: "GROUP_TYPE_DAILY",
        filters: [range(dN(-29), T())],
        metric: REFUNDS,
        field: "refund_amount",
        limit: 50,
      });
      await expect.poll(async () => blocks.evaluateAll((els) => els.map((e) => e.getAttribute("data-row-key")))).toEqual(ranked.keys);
      expect(ranked.keys, "only the day with refunds").toEqual([T()]);
      await page.screenshot({ path: test.info().outputPath("phone-refunds.png"), fullPage: true });
      expect(errors, "no console errors on the phone").toEqual([]);
    } finally {
      await ctx.close();
    }
  });

  test("5-page. Rows = Product: Refunds is dropped with the toast and greyed in the picker with the reason; adding Refunds clears a Product filter and says so; no refused request is sent", async ({
    page,
  }) => {
    const calls = recordAnalytic(page);
    await useWarehouse(page, shop.wh);
    await openReport(page, `?g=daily&m=${ITEMS},${REFUNDS}&r=30d`);
    await expect(chip(page, REFUNDS)).toBeVisible();
    await pickRows(page, "Product");
    await expect(page.getByText("Removed Refunds", { exact: true })).toBeVisible();
    await expect(page.getByText("It can't be split into products.", { exact: true })).toBeVisible();
    await expect.poll(() => params(page)).toEqual({ g: "product", m: ITEMS, r: "30d" });
    await expect(chip(page, REFUNDS)).toHaveCount(0);

    await page.getByTestId("analytics-add-metric").click();
    const menu = page.getByTestId("analytics-metric-menu");
    await menu.getByRole("button", { name: "Sales", exact: true }).click();
    const row = menu.getByTestId(`analytics-metric-${slug(REFUNDS)}`);
    await expect(row).toContainText("Refunds");
    await expect(row).toContainText("Can't be split into products");
    await expect(row).toHaveAttribute("data-disabled", "");
    await expect(menu.getByRole("checkbox", { name: /Refunds/ })).toBeDisabled();
    await row.click({ force: true });
    await expect(menu.getByRole("checkbox", { name: /Refunds/ })).not.toBeChecked();
    await menu.getByRole("button", { name: "Done", exact: true }).click();
    await expect(chip(page, REFUNDS)).toHaveCount(0);

    // A Product filter on Product sales by day, then add Refunds: the filter goes, with the reason.
    await openReport(page, `?g=daily&m=${ITEMS}&r=30d&product=${shop.productId}`);
    await expect(page.getByTestId("analytics-filters").getByRole("combobox", { name: "Product", exact: true })).toBeVisible();
    await page.getByTestId("analytics-add-metric").click();
    await menu.getByRole("button", { name: "Sales", exact: true }).click();
    await menu.getByTestId(`analytics-metric-${slug(REFUNDS)}`).click();
    await menu.getByRole("button", { name: "Done", exact: true }).click();
    await expect(page.getByText("Cleared the Product filter", { exact: true })).toBeVisible();
    await expect(page.getByText("Refunds can't be narrowed by it.", { exact: true })).toBeVisible();
    await expect.poll(() => params(page)).toEqual({ g: "daily", m: `${ITEMS},${REFUNDS}`, r: "30d" });
    // Product sales and Refunds share the date and the Cashier: the Product filter is gone, the Cashier one stays.
    const visible = page.getByTestId("analytics-filters").getByRole("combobox").filter({ visible: true });
    await expect(visible).toHaveCount(1);
    await expect(page.getByTestId("analytics-filters").getByRole("combobox", { name: "Cashier", exact: true })).toBeVisible();
    await expect(page.getByTestId("analytics-filters").getByRole("combobox", { name: "Product", exact: true })).toHaveCount(0);
    await tilesWhenLoaded(page, 7);
    await page.waitForLoadState("networkidle");

    // Nothing the server would refuse was asked: no Refunds read with a product filter or the product group.
    const bad = calls.filter((c) => {
      const metrics = (c.body.metricIds as string[] | undefined) ?? [((c.body.sort ?? {}) as { metricId?: string }).metricId ?? ""];
      const withProduct = JSON.stringify(c.body.filters ?? []).includes("productFilter") || c.body.groupBy === "GROUP_TYPE_PRODUCT";
      return metrics.includes(REFUNDS) && withProduct;
    });
    expect(bad, "no Refunds read by product").toEqual([]);
  });

  test("11. id locale: the Refunds labels (chip, tiles) read in Bahasa; the Dashboard profit tile reads \"Laba hari ini\" and opens the default report", async ({
    page,
    request,
  }) => {
    const owner = await ownerToken(request);
    await useWarehouse(page, shop.wh);
    await page.addInitScript(() => localStorage.setItem("justmart_lang", "id"));
    await openReport(page, `?g=daily&m=${REFUNDS}&r=30d`);
    await expect(chip(page, REFUNDS)).toContainText("Refund");
    const tiles = await tilesWhenLoaded(page, 3);
    expect(tiles.map((t) => t.label)).toEqual(["Transaksi di-refund", "Jumlah refund", "Refund kembali ke stok"]);
    const sum = await summaryOf(request, owner, shop.wh, REFUNDS, range30());
    expect(tiles[0].value).toBe("2");
    expect(tiles[2].value).toBe("1");
    expect(norm(tiles[1].value)).toBe(norm(new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(sum.refundAmount)));
    await expect(page.locator("main")).not.toContainText(/analytics\.|dashboard\.tile/);
    // The picker's Sales category ("Penjualan") lists "Refund".
    await page.getByTestId("analytics-add-metric").click();
    const menu = page.getByTestId("analytics-metric-menu");
    await menu.getByRole("button", { name: "Penjualan", exact: true }).click();
    await expect(menu.getByTestId(`analytics-metric-${slug(REFUNDS)}`)).toContainText("Refund");
    await menu.getByRole("button", { name: "Selesai", exact: true }).click();
    await expect(menu).toBeHidden();

    // The Dashboard.
    await page.goto("/");
    const tile = page.getByRole("link", { name: /Laba hari ini/ });
    await expect(tile).toBeVisible();
    await expect(page.getByText("Profit hari ini")).toHaveCount(0);
    await tile.click();
    await page.waitForURL((u) => u.pathname === "/analytics" && u.searchParams.has("g"));
    expect(new URL(page.url()).search).toBe("?g=daily&m=metrics%2Fsales&r=30d");
  });
});
