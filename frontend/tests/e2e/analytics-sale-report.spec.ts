import type { APIRequestContext } from "@playwright/test";

import {
  addDays,
  addStock,
  allPages,
  call,
  createCashier,
  createCustomer,
  createStockedProduct,
  createWarehouse,
  customerF,
  dayKey,
  days,
  type Figures,
  ids,
  ITEM_FIELDS,
  itemFigures,
  ITEMS,
  marker,
  me,
  metricData,
  metricSearch,
  mondayOf,
  ownerToken,
  type ProductRec,
  range,
  refund,
  rowsOf,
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

// Analytics revamp, step 3: the two SALE metrics served from the event-fed daily report tables
// (sale_daily_reports / sale_item_daily_reports, folded by the `sale_report` subscriber of sale_completed /
// sale_refunded). These are the scenarios a LIVE server can show on today's date: every sale is made through the
// till's own RPCs, the bus folds it within about a second, and the figures are read over Connect JSON. The scenarios
// that need past days (a refund two days later, a 00:30 sale, a Sunday, the upgrade backfill) are in
// analytics-sale-report-history.spec.ts.
//
// Each test opens its own warehouse: the metrics are scoped to the caller's active warehouse (X-Warehouse-Id), so
// the figures are exact whatever else is in the database.

const FOLD_TIMEOUT = 15_000;

/**
 * Wait until the bus has folded the sales into BOTH report tables of the warehouse: the Sales and the Product sales
 * headlines over the range equal what the sales add up to (sign -1 = refunded). Waiting on the Sales count alone is
 * not enough: a later sale in the same Sales cell is counted as soon as ANY event of that cell is folded (the fold
 * recomputes the cell from the sales tables), while its Product sales cells wait for its own event.
 */
async function waitForSales(
  request: APIRequestContext,
  token: string,
  wh: string,
  filters: unknown[],
  parts: Array<{ sale: SaleRec; sign?: number }>,
): Promise<void> {
  const want = { sales: salesFigures(parts), items: itemFigures(parts) };
  await expect
    .poll(
      async () => ({
        sales: await summaryOf(request, token, wh, SALES, filters),
        items: await summaryOf(request, token, wh, ITEMS, filters),
      }),
      { message: `both report tables hold the ${parts.length} sale part(s) of the warehouse`, timeout: FOLD_TIMEOUT },
    )
    .toEqual(want);
}

function expectFigures(actual: Figures | undefined, expected: Figures, what: string) {
  expect(actual, `${what}: ${show(actual)} vs expected ${show(expected)}`).toEqual(expected);
}

test.describe("analytics sale report: live figures (SaleAnalyticService over the report tables)", () => {
  test("3. a service fee is in metrics/sales revenue and service_fee, not in metrics/sales/items item_revenue", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SR3${m}`, `SR fee ${m}`);
    const p = await createStockedProduct(request, owner, wh, `SR3-${m}`, `SR Fee Item ${m}`, 10_000, 4_000);

    // 2 × 10.000 = 20.000, line discount 1.000 → line 19.000; cart discount 500; fee 2.500.
    const withFee = await sell(request, owner, wh, [{ product: p, qty: 2 }], {
      lineDiscount: { productId: p.id, amount: 1_000 },
      cartDiscount: 500,
      fee: 2_500,
    });
    expect(withFee.lines[0].lineTotal, "the line after its discount").toBe(19_000);
    expect(withFee.fee).toBe(2_500);
    expect(withFee.total, "the sale total: lines − cart discount + fee").toBe(19_000 - 500 + 2_500);
    const plain = await sell(request, owner, wh, [{ product: p, qty: 1 }]);
    expect(plain.total).toBe(10_000);

    const T = dayKey(today());
    const F = [range(T, T)];
    await waitForSales(request, owner, wh, F, [{ sale: withFee }, { sale: plain }]);

    const sales = await summaryOf(request, owner, wh, SALES, F);
    expectFigures(
      sales,
      {
        revenue: 21_000 + 10_000, // the fee is IN revenue
        cogs: 3 * 4_000,
        profit: 31_000 - 12_000,
        salesCount: 2,
        serviceFee: 2_500,
        discount: 1_000 + 500,
      },
      "metrics/sales headline",
    );
    const items = await summaryOf(request, owner, wh, ITEMS, F);
    expectFigures(
      items,
      {
        itemRevenue: 19_000 + 10_000, // no fee, no cart discount
        cogs: 12_000,
        grossProfit: 29_000 - 12_000,
        qtySold: 3,
      },
      "metrics/sales/items headline",
    );
    expect(sales.revenue - items.itemRevenue, "the two revenues differ by exactly fee − cart discount").toBe(2_500 - 500);

    // Both metrics in one MetricData call: one answer per metric, in the asked order, each its own case.
    const both = await metricData(request, owner, wh, { group: "GROUP_TYPE_SUMMARY", filters: F, metrics: [ITEMS, SALES] });
    expect(both.answers.map((a) => a.case)).toEqual(["salesItemsSummary", "salesSummary"]);
    expectFigures(both.answers[0].summary, items, "items (asked first)");
    expectFigures(both.answers[1].summary, sales, "sales (asked second)");

    // The same split under a group: today's row and the cashier's row carry the same figures.
    const daily = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [T]);
    expectFigures(daily[T], sales, "metrics/sales DAILY today");
    const byUser = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_USER", F, [withFee.cashierId]);
    expectFigures(byUser[withFee.cashierId], items, "metrics/sales/items USER owner");
  });

  test("4. the headline (SUMMARY) equals the sum of every row across all pages, USER and PRODUCT (and CUSTOMER, DAILY)", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SR4${m}`, `SR headline ${m}`);
    const prices = [1_000, 2_500, 4_000, 7_000, 12_000];
    const P: ProductRec[] = [];
    for (let i = 0; i < prices.length; i++) {
      P.push(await createStockedProduct(request, owner, wh, `SR4-${m}-${i}`, `SR Headline ${m} ${i}`, prices[i], 300 + 100 * i));
    }
    const cashier = await createCashier(request, owner, `4${m}`, [wh]);
    const k1 = await createCustomer(request, owner, `SR4 K1 ${m}`);
    const k2 = await createCustomer(request, owner, `SR4 K2 ${m}`);

    const sold: SaleRec[] = [];
    sold.push(await sell(request, owner, wh, [{ product: P[0], qty: 3 }, { product: P[1], qty: 1 }]));
    sold.push(await sell(request, owner, wh, [{ product: P[2], qty: 2 }], { customerId: k1, fee: 700 }));
    sold.push(
      await sell(request, owner, wh, [{ product: P[3], qty: 1 }, { product: P[4], qty: 2 }], {
        customerId: k2,
        cartDiscount: 300,
      }),
    );
    sold.push(await sell(request, cashier.token, wh, [{ product: P[0], qty: 1 }, { product: P[4], qty: 1 }]));
    sold.push(
      await sell(request, cashier.token, wh, [{ product: P[1], qty: 4 }], {
        customerId: k1,
        lineDiscount: { productId: P[1].id, amount: 200 },
      }),
    );
    // Sold and refunded today: it nets out of today's cells.
    const back = await sell(request, owner, wh, [{ product: P[2], qty: 1 }], { customerId: k2 });
    await refund(request, owner, back.id, true);

    const T = today();
    const F = [range(dayKey(addDays(T, -6)), dayKey(T))];
    await waitForSales(
      request,
      owner,
      wh,
      F,
      sold.map((sale) => ({ sale })),
    );

    const expectedSales = salesFigures(sold.map((sale) => ({ sale })));
    const expectedItems = itemFigures(sold.map((sale) => ({ sale })));
    const headSales = await summaryOf(request, owner, wh, SALES, F);
    const headItems = await summaryOf(request, owner, wh, ITEMS, F);
    expectFigures(headSales, expectedSales, "metrics/sales headline vs the sales made");
    expectFigures(headItems, expectedItems, "metrics/sales/items headline vs the lines sold");

    const tables: Array<{ metric: string; group: string; limit: number; field: string; head: Figures; keys: number }> = [
      { metric: SALES, group: "GROUP_TYPE_USER", limit: 1, field: "revenue", head: headSales, keys: 2 },
      { metric: SALES, group: "GROUP_TYPE_CUSTOMER", limit: 1, field: "profit", head: headSales, keys: 3 },
      { metric: SALES, group: "GROUP_TYPE_DAILY", limit: 1, field: "sales_count", head: headSales, keys: 1 },
      { metric: ITEMS, group: "GROUP_TYPE_USER", limit: 1, field: "item_revenue", head: headItems, keys: 2 },
      { metric: ITEMS, group: "GROUP_TYPE_PRODUCT", limit: 2, field: "item_revenue", head: headItems, keys: 5 },
      { metric: ITEMS, group: "GROUP_TYPE_PRODUCT", limit: 3, field: "qty_sold", head: headItems, keys: 5 },
    ];
    for (const t of tables) {
      const what = `${t.metric} by ${t.group} (pages of ${t.limit}, sorted by ${t.field})`;
      const pages = await allPages(request, owner, wh, {
        group: t.group,
        filters: F,
        metric: t.metric,
        field: t.field,
        limit: t.limit,
      });
      const keys = pages.flat();
      expect(new Set(keys).size, `${what}: no key on two pages`).toBe(keys.length);
      expect(keys.length, `${what}: every key with figures`).toBe(t.keys);
      const rows: Figures[] = [];
      for (const page of pages) {
        if (page.length === 0) continue;
        const got = await rowsOf(request, owner, wh, t.metric, t.group, F, page);
        rows.push(...page.map((k) => got[k]));
      }
      const fields = t.metric === SALES ? SALES_FIELDS : ITEM_FIELDS;
      expectFigures(sumFigures(rows, fields), t.head, `${what}: Σ rows = SUMMARY`);
    }

    // A narrower filter keeps the rule: Σ USER rows under a customer filter = that filter's headline.
    const FK = [...F, customerF(k1)];
    const headK1 = await summaryOf(request, owner, wh, SALES, FK);
    expectFigures(
      headK1,
      salesFigures(sold.filter((s) => s.customerId === k1).map((sale) => ({ sale }))),
      "metrics/sales headline for customer K1",
    );
    const ownerId = await me(request, owner);
    const k1Rows = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_USER", FK, [ownerId, cashier.id]);
    expectFigures(sumFigures(Object.values(k1Rows), SALES_FIELDS), headK1, "Σ USER rows for K1 = K1 headline");
  });

  test("5. MetricSearch by PRODUCT on item_revenue: ties broken by product id DESC, limit 2 pages with has_next, ASC flips", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SR5${m}`, `SR ranking ${m}`);
    const mk = (i: string, price: number) =>
      createStockedProduct(request, owner, wh, `SR5-${m}-${i}`, `SR Rank ${m} ${i}`, price, 100);
    const top = await mk("TOP", 10_000);
    const tA = await mk("A", 2_000);
    const tB = await mk("B", 3_000);
    const tC = await mk("C", 6_000);
    const low = await mk("LOW", 1_000);
    // TOP 10.000; A 3×2.000, B 2×3.000, C 1×6.000 all 6.000 (a three-way tie with different quantities); LOW 1.000.
    const s1 = await sell(request, owner, wh, [
      { product: top, qty: 1 },
      { product: tA, qty: 3 },
      { product: low, qty: 1 },
    ]);
    const s2 = await sell(request, owner, wh, [
      { product: tB, qty: 2 },
      { product: tC, qty: 1 },
    ]);
    const T = dayKey(today());
    const F = [range(T, T)];
    await waitForSales(request, owner, wh, F, [{ sale: s1 }, { sale: s2 }]);

    const tiesDesc = [tA.id, tB.id, tC.id].sort().reverse(); // the key DESC breaks the tie
    const search = (o: { asc?: boolean; offset: number; limit: number; field?: string }) =>
      metricSearch(request, owner, wh, {
        group: "GROUP_TYPE_PRODUCT",
        filters: F,
        metric: ITEMS,
        field: o.field ?? "item_revenue",
        sortType: o.asc ? "SORT_TYPE_ASC" : "SORT_TYPE_DESC",
        offset: o.offset,
        limit: o.limit,
      });

    // DESC, pages of 2.
    let p = await search({ offset: 0, limit: 2 });
    expect(p.keys, "DESC page 1: the top seller, then the highest id of the tie").toEqual([top.id, tiesDesc[0]]);
    expect(p.hasNext, "DESC page 1 has a next page").toBe(true);
    p = await search({ offset: 2, limit: 2 });
    expect(p.keys, "DESC page 2: the rest of the tie, id DESC").toEqual([tiesDesc[1], tiesDesc[2]]);
    expect(p.hasNext, "DESC page 2 has a next page").toBe(true);
    p = await search({ offset: 4, limit: 2 });
    expect(p.keys, "DESC page 3 (last): the lowest").toEqual([low.id]);
    expect(p.hasNext, "the last page has no next").toBe(false);

    // ASC: the ranking flips (lowest first, top last); a tie is still broken by the id DESC.
    p = await search({ asc: true, offset: 0, limit: 2 });
    expect(p.keys, "ASC page 1").toEqual([low.id, tiesDesc[0]]);
    expect(p.hasNext).toBe(true);
    p = await search({ asc: true, offset: 2, limit: 2 });
    expect(p.keys, "ASC page 2").toEqual([tiesDesc[1], tiesDesc[2]]);
    expect(p.hasNext).toBe(true);
    p = await search({ asc: true, offset: 4, limit: 2 });
    expect(p.keys, "ASC page 3 (last)").toEqual([top.id]);
    expect(p.hasNext).toBe(false);

    // has_next at the edges: an exactly full last page, one short, past the end.
    p = await search({ offset: 0, limit: 5 });
    expect(p.keys).toEqual([top.id, ...tiesDesc, low.id]);
    expect(p.hasNext, "5 keys in a page of 5: nothing follows").toBe(false);
    p = await search({ offset: 0, limit: 4 });
    expect(p.keys.length).toBe(4);
    expect(p.hasNext, "5 keys in a page of 4: one follows").toBe(true);
    p = await search({ offset: 5, limit: 2 });
    expect(p.keys, "past the end: no keys").toEqual([]);
    expect(p.hasNext).toBe(false);

    // Another field ranks by its own value; ties (TOP, C, LOW all sold 1) again by id DESC.
    p = await search({ offset: 0, limit: 5, field: "qty_sold" });
    const ones = [top.id, tC.id, low.id].sort().reverse();
    expect(p.keys, "by qty_sold: A(3), B(2), then the 1s id DESC").toEqual([tA.id, tB.id, ...ones]);

    // The ranked figures are what MetricData says for the same keys.
    const rows = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_PRODUCT", F, [top.id, ...tiesDesc, low.id]);
    expect([top, tA, tB, tC, low].map((x) => rows[x.id].itemRevenue)).toEqual([10_000, 6_000, 6_000, 6_000, 1_000]);
  });

  test("6. a user filter narrows the figures, never the keys: the other cashier comes back all zero", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const ownerId = await me(request, owner);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SR6${m}`, `SR user filter ${m}`);
    const pa = await createStockedProduct(request, owner, wh, `SR6-${m}-A`, `SR Filter ${m} A`, 2_000, 500);
    const pb = await createStockedProduct(request, owner, wh, `SR6-${m}-B`, `SR Filter ${m} B`, 3_000, 700);
    const never = await createStockedProduct(request, owner, wh, `SR6-${m}-N`, `SR Filter ${m} Never`, 9_000, 100);
    const cashier = await createCashier(request, owner, `6${m}`, [wh]);

    const byOwner = await sell(request, owner, wh, [{ product: pa, qty: 2 }]);
    const byCashier = await sell(request, cashier.token, wh, [{ product: pb, qty: 3 }]);
    expect(byCashier.cashierId).toBe(cashier.id);
    const T = today();
    const F = [range(dayKey(addDays(T, -1)), dayKey(T))];
    await waitForSales(request, owner, wh, F, [{ sale: byOwner }, { sale: byCashier }]);

    // Unfiltered, both cashiers have figures.
    let users = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_USER", F, [ownerId, cashier.id]);
    expectFigures(users[ownerId], salesFigures([{ sale: byOwner }]), "owner, no filter");
    expectFigures(users[cashier.id], salesFigures([{ sale: byCashier }]), "cashier, no filter");

    // Filtered to the owner: the cashier's key is still there, all zero.
    users = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_USER", [...F, userF(ownerId)], [ownerId, cashier.id]);
    expectFigures(users[ownerId], salesFigures([{ sale: byOwner }]), "owner, filtered to the owner");
    expectFigures(users[cashier.id], zero(SALES_FIELDS), "cashier, filtered to the owner (present, all zero)");

    // Product sales, filtered to the cashier: the owner's key and product come back zero.
    const fCashier = [...F, userF(cashier.id)];
    const itemUsers = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_USER", fCashier, [cashier.id, ownerId]);
    expectFigures(itemUsers[cashier.id], itemFigures([{ sale: byCashier }]), "items: cashier, filtered to the cashier");
    expectFigures(itemUsers[ownerId], zero(ITEM_FIELDS), "items: owner, filtered to the cashier");
    const products = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_PRODUCT", fCashier, [pa.id, pb.id, never.id]);
    expectFigures(products[pb.id], itemFigures([{ sale: byCashier }]), "items: B (the cashier's)");
    expectFigures(products[pa.id], zero(ITEM_FIELDS), "items: A (the owner's), filtered to the cashier");
    expectFigures(products[never.id], zero(ITEM_FIELDS), "items: a product never sold");

    // A time group keeps its days too: yesterday has nothing.
    const dayRows = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", fCashier, [
      dayKey(addDays(T, -1)),
      dayKey(T),
    ]);
    expectFigures(dayRows[dayKey(addDays(T, -1))], zero(SALES_FIELDS), "yesterday, filtered to the cashier");
    expectFigures(dayRows[dayKey(T)], salesFigures([{ sale: byCashier }]), "today, filtered to the cashier");

    // The headline follows the filter.
    expectFigures(await summaryOf(request, owner, wh, SALES, fCashier), salesFigures([{ sale: byCashier }]), "headline, cashier");
    // A search under the filter lists only the keys with figures in that scope.
    const s = await metricSearch(request, owner, wh, {
      group: "GROUP_TYPE_USER",
      filters: [...F, userF(ownerId)],
      metric: SALES,
      field: "revenue",
    });
    expect(s.keys, "search filtered to the owner").toEqual([ownerId]);
  });

  test('7. CUSTOMER: walk-in sales are the key ""; WEEKLY/MONTHLY/YEARLY keys are the period\'s first day', async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SR7${m}`, `SR customers ${m}`);
    const pa = await createStockedProduct(request, owner, wh, `SR7-${m}-A`, `SR Cust ${m} A`, 1_000, 200);
    const pb = await createStockedProduct(request, owner, wh, `SR7-${m}-B`, `SR Cust ${m} B`, 5_000, 900);
    const k = await createCustomer(request, owner, `SR7 K ${m}`);

    const walk1 = await sell(request, owner, wh, [{ product: pa, qty: 1 }]);
    const withK = await sell(request, owner, wh, [{ product: pa, qty: 2 }], { customerId: k });
    const walk2 = await sell(request, owner, wh, [{ product: pb, qty: 1 }]);
    expect(walk1.customerId).toBe("");
    const T = today();
    const monday = mondayOf(T);
    const F = [range(dayKey(addDays(monday, -7)), dayKey(T))];
    await waitForSales(request, owner, wh, F, [{ sale: walk1 }, { sale: withK }, { sale: walk2 }]);
    const head = await summaryOf(request, owner, wh, SALES, F);

    // The search lists the walk-in row as "" next to the customer's id (walk-in 6.000 > K 2.000).
    const s = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_CUSTOMER", filters: F, metric: SALES, field: "revenue" });
    expect(s.keys, "CUSTOMER keys by revenue DESC").toEqual(["", k]);
    expect(s.hasNext).toBe(false);
    const rows = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_CUSTOMER", F, ["", k]);
    expectFigures(rows[""], salesFigures([{ sale: walk1 }, { sale: walk2 }]), 'walk-in row ""');
    expectFigures(rows[k], salesFigures([{ sale: withK }]), "customer K's row");
    expectFigures(sumFigures([rows[""], rows[k]], SALES_FIELDS), head, "the walk-in row makes the rows add up to the headline");
    // Asking "" alone still answers the walk-in row.
    const walkOnly = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_CUSTOMER", F, [""]);
    expectFigures(walkOnly[""], rows[""], 'walk-in row asked alone');

    // WEEKLY: today's sales are in the week of this week's Monday; last week's Monday is present and zero.
    const wk = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_WEEKLY", filters: F, metric: SALES, field: "revenue" });
    expect(wk.keys, "WEEKLY key = this week's Monday").toEqual([dayKey(monday)]);
    const weeks = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_WEEKLY", F, [dayKey(addDays(monday, -7)), dayKey(monday)]);
    expectFigures(weeks[dayKey(monday)], head, "this week");
    expectFigures(weeks[dayKey(addDays(monday, -7))], zero(SALES_FIELDS), "last week");

    // MONTHLY / YEARLY keys are the 1st of the month / Jan 1st, read over a range inside the period.
    const FT = [range(dayKey(T), dayKey(T))];
    const first = new Date(T.getFullYear(), T.getMonth(), 1);
    const jan1 = new Date(T.getFullYear(), 0, 1);
    for (const [group, key] of [
      ["GROUP_TYPE_MONTHLY", dayKey(first)],
      ["GROUP_TYPE_YEARLY", dayKey(jan1)],
      ["GROUP_TYPE_DAILY", dayKey(T)],
    ] as const) {
      const ks = await metricSearch(request, owner, wh, { group, filters: FT, metric: SALES, field: "sales_count" });
      expect(ks.keys, `${group} key`).toEqual([key]);
      const r = await rowsOf(request, owner, wh, SALES, group, FT, [key]);
      expectFigures(r[key], head, `${group} ${key}`);
    }
  });

  test("8. a sale in another warehouse is not in the caller's figures; switching X-Warehouse-Id shows it there", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const ownerId = await me(request, owner);
    const m = marker();
    const whA = await createWarehouse(request, owner, `SR8A${m}`, `SR scope A ${m}`);
    const whB = await createWarehouse(request, owner, `SR8B${m}`, `SR scope B ${m}`);
    const p = await createStockedProduct(request, owner, whA, `SR8-${m}`, `SR Scope ${m}`, 4_000, 1_000);
    // The same product, stocked in B too.
    await addStock(request, owner, whB, p.id, `SR8-${m}-B2`, 1_000, 50);

    const T = dayKey(today());
    const F = [range(T, T)];
    // The owner's default warehouse (no header): its headline before and after.
    const defaultBefore = await summaryOf(request, owner, "", SALES, F);
    const defaultItemsBefore = await summaryOf(request, owner, "", ITEMS, F);

    const inB = await sell(request, owner, whB, [{ product: p, qty: 3 }]);
    expect(inB.warehouseId).toBe(whB);
    await waitForSales(request, owner, whB, F, [{ sale: inB }]);

    expectFigures(await summaryOf(request, owner, whB, SALES, F), salesFigures([{ sale: inB }]), "B (where it was sold)");
    expectFigures(await summaryOf(request, owner, whA, SALES, F), zero(SALES_FIELDS), "A");
    expectFigures(await summaryOf(request, owner, whA, ITEMS, F), zero(ITEM_FIELDS), "A, items");
    const inA = await rowsOf(request, owner, whA, ITEMS, "GROUP_TYPE_PRODUCT", F, [p.id]);
    expectFigures(inA[p.id], zero(ITEM_FIELDS), "A, the product's row (present, all zero)");
    const inBRows = await rowsOf(request, owner, whB, ITEMS, "GROUP_TYPE_PRODUCT", F, [p.id]);
    expectFigures(inBRows[p.id], itemFigures([{ sale: inB }]), "B, the product's row");
    const searchA = await metricSearch(request, owner, whA, { group: "GROUP_TYPE_USER", filters: F, metric: SALES, field: "revenue" });
    expect(searchA.keys, "A has no keys").toEqual([]);
    const searchB = await metricSearch(request, owner, whB, { group: "GROUP_TYPE_USER", filters: F, metric: SALES, field: "revenue" });
    expect(searchB.keys, "B lists the owner").toEqual([ownerId]);

    // The owner's default warehouse did not move either.
    expectFigures(await summaryOf(request, owner, "", SALES, F), defaultBefore, "default warehouse, metrics/sales");
    expectFigures(await summaryOf(request, owner, "", ITEMS, F), defaultItemsBefore, "default warehouse, items");
  });

  test("9. as_of_unix: about now once a sale is folded; while one is not, it never claims a time past that sale", async ({
    request,
  }) => {
    // The bus is kicked by every enqueue, so a sale is usually folded (~10 ms) before the next read arrives and the
    // "not folded yet" branch below rarely fires (the annotation counts it). A fold that STAYS stuck is checked
    // outside the suite, since it needs a poisoned outbox row: justmart_e2e_data/logs/t_385bfd3a/asof_poison_probe.py.
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SR9${m}`, `SR as of ${m}`);
    const p = await createStockedProduct(request, owner, wh, `SR9-${m}`, `SR AsOf ${m}`, 1_500, 500);
    const T = dayKey(today());
    const F = [range(T, T)];

    let sawUnfolded = 0;
    for (let i = 1; i <= 4; i++) {
      const sale = await sell(request, owner, wh, [{ product: p, qty: 1 }]);
      expect(sale.completedAt, "the sale carries its completion time").toBeGreaterThan(0);
      const started = Date.now();
      let folded = false;
      while (!folded) {
        const d = await metricData(request, owner, wh, { group: "GROUP_TYPE_SUMMARY", filters: F, metrics: [SALES] });
        const now = Date.now() / 1000;
        const count = d.answers[0].summary!.salesCount;
        expect(d.asOf, "as_of_unix is always set").toBeGreaterThan(0);
        expect(d.asOf, "as_of never claims a time after the answer was read").toBeLessThanOrEqual(Math.ceil(now) + 1);
        if (count < i) {
          sawUnfolded++;
          // Not folded yet: as_of must not claim past the sale (its event is created in the same transaction, a few
          // ms after completed_at, hence the 1 s of truncation slack).
          expect(d.asOf, `sale ${i} not folded yet: as_of ${d.asOf} vs completed ${sale.completedAt}`).toBeLessThanOrEqual(
            sale.completedAt + 1,
          );
        } else {
          expect(count, "never more than the sales made").toBe(i);
          folded = true;
          expect(d.asOf, "folded: as_of is at or after the sale").toBeGreaterThanOrEqual(sale.completedAt);
          expect(now - d.asOf, "folded: as_of is about now").toBeLessThan(3);
        }
        expect(Date.now() - started, `sale ${i} is folded within ${FOLD_TIMEOUT} ms`).toBeLessThan(FOLD_TIMEOUT);
      }
    }
    // A grouped read carries as_of too.
    const grouped = await metricData(request, owner, wh, {
      group: "GROUP_TYPE_DAILY",
      filters: F,
      keys: days(T),
      metrics: [SALES, ITEMS],
    });
    expect(Date.now() / 1000 - grouped.asOf).toBeLessThan(3);
    test.info().annotations.push({
      type: "as_of",
      description: `reads that caught a sale before its fold: ${sawUnfolded}`,
    });
  });

  test("11. a refund through the till's RefundSale (restock and money-only) takes the sale back within seconds", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SR11${m}`, `SR refund ${m}`);
    const p = await createStockedProduct(request, owner, wh, `SR11-${m}`, `SR Refund ${m}`, 8_000, 3_000);
    const T = dayKey(today());
    const F = [range(T, T)];

    const restocked = await sell(request, owner, wh, [{ product: p, qty: 2 }], { fee: 1_000 });
    const moneyOnly = await sell(request, owner, wh, [{ product: p, qty: 1 }], { cartDiscount: 500 });
    await waitForSales(request, owner, wh, F, [{ sale: restocked }, { sale: moneyOnly }]);
    expectFigures(
      await summaryOf(request, owner, wh, SALES, F),
      salesFigures([{ sale: restocked }, { sale: moneyOnly }]),
      "before the refunds",
    );

    // Goods back on the shelf.
    let t0 = Date.now();
    await refund(request, owner, restocked.id, true);
    await waitForSales(request, owner, wh, F, [{ sale: restocked }, { sale: moneyOnly }, { sale: restocked, sign: -1 }]);
    const restockMs = Date.now() - t0;
    expectFigures(await summaryOf(request, owner, wh, SALES, F), salesFigures([{ sale: moneyOnly }]), "after the restock refund");
    expectFigures(await summaryOf(request, owner, wh, ITEMS, F), itemFigures([{ sale: moneyOnly }]), "items after the restock refund");

    // Money only: the goods stay with the customer, the report still takes the whole sale back (cost included).
    t0 = Date.now();
    await refund(request, owner, moneyOnly.id, false);
    await waitForSales(request, owner, wh, F, [
      { sale: restocked },
      { sale: moneyOnly },
      { sale: restocked, sign: -1 },
      { sale: moneyOnly, sign: -1 },
    ]);
    const moneyMs = Date.now() - t0;
    expectFigures(await summaryOf(request, owner, wh, SALES, F), zero(SALES_FIELDS), "after both refunds");
    expectFigures(await summaryOf(request, owner, wh, ITEMS, F), zero(ITEM_FIELDS), "items after both refunds");
    const daily = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [T]);
    expectFigures(daily[T], zero(SALES_FIELDS), "today's row is present and nets to zero");
    const s = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_PRODUCT", filters: F, metric: ITEMS, field: "item_revenue" });
    expect(s.keys, "nothing left to rank").toEqual([]);
    test.info().annotations.push({ type: "refund fold", description: `restock ${restockMs} ms, money-only ${moneyMs} ms` });
    expect(restockMs, "restock refund folded within a few seconds").toBeLessThan(10_000);
    expect(moneyMs, "money-only refund folded within a few seconds").toBeLessThan(10_000);
  });

  test("extra: qty_sold is in base units (2 boxes of 10 = 20) and COGS is each FEFO lot's cost", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `SRU${m}`, `SR units ${m}`);
    const created = await call<{ product: { id: string; units?: Array<{ id: string; name: string; factor?: string }> } }>(
      request,
      owner,
      "inventory_iface.v1.ProductService/CreateProduct",
      {
        sku: `SRU-${m}`,
        name: `SR Units ${m}`,
        unit: "tablet",
        unitPrice: "3000",
        units: [{ name: "box", factor: "10", sellPrice: "25000", sellable: true, purchasable: true, active: true }],
      },
    );
    const box = (created.product.units ?? []).find((u) => u.name === "box");
    expect(box, "the box unit exists").toBeDefined();
    // FEFO: 15 tablets expiring first at 1.000, then 1.300.
    await addStock(request, owner, wh, created.product.id, `SRU-${m}-1`, 1_000, 15, "2098-01-31");
    await addStock(request, owner, wh, created.product.id, `SRU-${m}-2`, 1_300, 100, "2099-12-31");

    const S = "pos_iface.v1.SaleService";
    const draft = (await call<{ sale: { id: string } }>(request, owner, `${S}/StartSale`, {}, wh)).sale;
    const withBox = await call<{ sale: { total?: string; items?: Array<{ baseQty?: number; lineTotal?: string }> } }>(
      request,
      owner,
      `${S}/AddItem`,
      { saleId: draft.id, productId: created.product.id, qty: 2, productUnitId: box!.id },
      wh,
    );
    expect(withBox.sale.items?.[0]?.baseQty, "2 boxes are 20 tablets").toBe(20);
    await call(
      request,
      owner,
      `${S}/CompleteSale`,
      { saleId: draft.id, paymentSource: "PAYMENT_SOURCE_CASH", paidAmount: withBox.sale.total },
      wh,
    );
    const T = dayKey(today());
    const F = [range(T, T)];
    const cogs = 15 * 1_000 + 5 * 1_300;
    await expect
      .poll(() => summaryOf(request, owner, wh, ITEMS, F), { message: "items: 2 boxes", timeout: FOLD_TIMEOUT })
      .toEqual({ itemRevenue: 50_000, cogs, grossProfit: 50_000 - cogs, qtySold: 20 });
    expectFigures(
      await summaryOf(request, owner, wh, SALES, F),
      { revenue: 50_000, cogs, profit: 50_000 - cogs, salesCount: 1, serviceFee: 0, discount: 0 },
      "sales: 2 boxes",
    );
  });
});
