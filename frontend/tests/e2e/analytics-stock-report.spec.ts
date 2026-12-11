import type { APIRequestContext } from "@playwright/test";

import {
  addDays,
  call,
  createWarehouse,
  dayKey,
  type Figures,
  ITEMS,
  marker,
  mondayOf,
  ownerToken,
  productF,
  type ProductRec,
  range,
  refund,
  rpc,
  SALES,
  sell,
  show,
  summaryOf,
  today,
} from "./_saleReport";
import {
  addLot,
  cancelReceipt,
  createPO,
  createProduct,
  createSupplier,
  expectReady,
  FOLD_TIMEOUT,
  getBatch,
  getPO,
  READY_FIELDS,
  ready,
  readyData,
  readyRows,
  readySearch,
  readySummary,
  receive,
  recordMovement,
  sendPO,
  setLotCost,
  transfer,
  updatePO,
  voidPO,
  waitReady,
} from "./_stockReport";
import { expect, test } from "./_helpers";

// Analytics revamp, step 4: Ready stock (`metrics/stock/ready`, StockAnalyticService) served from the stock report
// tables, folded by the `stock_report` subscriber of stock_moved / purchase_order_changed (and sale_report's refold on
// batch_cost_changed). These are the scenarios a LIVE server can show: every write goes through the real RPCs, the
// bus folds it within about a second, the figures are read over Connect JSON. Past days (a day with no movement
// repeating the day before, a lot entering the expiry window, a cost correction of past sales, the upgrade backfill)
// are in analytics-stock-report-history.spec.ts.
//
// Every figure is a POSITION at the close of a day: units, value (Σ units × the lot's cost), ongoing (ordered −
// received on the warehouse's open orders), expiring_units / expiring_value (lots on hand with day <= expiry < day+30).

const T = today();
const TK = dayKey(T);
const TODAY = [range(TK, TK)];

function rec(id: string, sku: string, price: number, cost: number): ProductRec {
  return { id, sku, name: sku, price, cost };
}

function sumRows(rows: Figures[]): Figures {
  const out = ready();
  for (const r of rows) for (const f of READY_FIELDS) out[f] += r[f];
  return out;
}

async function waitSales(request: APIRequestContext, token: string, wh: string, filters: unknown[], cogs: number) {
  await expect
    .poll(async () => ({
      sales: (await summaryOf(request, token, wh, SALES, filters)).cogs,
      items: (await summaryOf(request, token, wh, ITEMS, filters)).cogs,
    }), { message: `metrics/sales and items cogs reach ${cogs}`, timeout: FOLD_TIMEOUT })
    .toEqual({ sales: cogs, items: cogs });
}

test.describe("analytics stock report: Ready stock, live (StockAnalyticService over the stock report tables)", () => {
  test("1. receiving a PO line of 10 at lot cost C: units 10, value 10×C, ongoing −10; selling 3 at the till leaves 7 within seconds", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS1${m}`, `RS receive ${m}`);
    const sup = await createSupplier(request, owner, `RS1${m}`, `RS Supplier 1 ${m}`);
    const C = 1_250;
    const p = await createProduct(request, owner, `RS1-${m}`, `RS Receive ${m}`, 4_000);

    expectReady(await readySummary(request, owner, wh, TODAY), ready(), "a new warehouse holds nothing");
    const po = await createPO(request, owner, wh, sup, [{ productId: p.id, qty: 10, cost: C }]);
    await sendPO(request, owner, po.id);
    await waitReady(request, owner, wh, TODAY, ready({ ongoing: 10 }), "the sent order");

    const rc = await receive(request, owner, po.id, [{ itemId: po.items![0].id, qty: 10, batchNumber: `RS1-${m}` }]);
    const lot = await getBatch(request, owner, rc.batchIds[0], wh);
    expect(Number(lot.costPrice), "the received lot costs C").toBe(C);
    expect((await getPO(request, owner, po.id)).status).toBe("PO_STATUS_RECEIVED");
    await waitReady(request, owner, wh, TODAY, ready({ units: 10, value: 10 * C }), "received: on hand, no longer on its way");
    const rows = await readyRows(request, owner, wh, "GROUP_TYPE_PRODUCT", TODAY, [p.id]);
    expectReady(rows[p.id], ready({ units: 10, value: 10 * C }), "the product's row");
    const daily = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", TODAY, [TK]);
    expectReady(daily[TK], ready({ units: 10, value: 10 * C }), "today's row");

    const t0 = Date.now();
    await sell(request, owner, wh, [{ product: rec(p.id, `RS1-${m}`, 4_000, C), qty: 3 }]);
    await waitReady(request, owner, wh, TODAY, ready({ units: 7, value: 7 * C }), "after selling 3");
    const ms = Date.now() - t0;
    test.info().annotations.push({ type: "fold", description: `sale to Ready stock: ${ms} ms` });
    expect(ms, "the sale reaches Ready stock within a few seconds").toBeLessThan(5_000);
    expectReady(
      (await readyRows(request, owner, wh, "GROUP_TYPE_PRODUCT", TODAY, [p.id]))[p.id],
      ready({ units: 7, value: 7 * C }),
      "the product's row after the sale",
    );
  });

  test("2. expiring: a lot expiring in 10 days counts, one in 40 days does not, one expired yesterday counts in units only", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS2${m}`, `RS expiring ${m}`);
    // One product per lot (the boundaries included: today itself counts, +29 counts, +30 does not).
    const lots = [
      { key: "E10", days: 10, qty: 4, cost: 1_000, expiring: true },
      { key: "E40", days: 40, qty: 6, cost: 2_000, expiring: false },
      { key: "EX", days: -1, qty: 3, cost: 500, expiring: false },
      { key: "E0", days: 0, qty: 2, cost: 100, expiring: true },
      { key: "E29", days: 29, qty: 1, cost: 10, expiring: true },
      { key: "E30", days: 30, qty: 5, cost: 7, expiring: false },
    ];
    const ids: Record<string, string> = {};
    let want = ready();
    const each: Record<string, Figures> = {};
    for (const l of lots) {
      const p = await createProduct(request, owner, `RS2-${m}-${l.key}`, `RS Expiry ${m} ${l.key}`, 9_000);
      ids[l.key] = p.id;
      await addLot(request, owner, wh, p.id, `RS2-${m}-${l.key}`, l.cost, l.qty, dayKey(addDays(T, l.days)));
      each[l.key] = ready({
        units: l.qty,
        value: l.qty * l.cost,
        expiringUnits: l.expiring ? l.qty : 0,
        expiringValue: l.expiring ? l.qty * l.cost : 0,
      });
      want = sumRows([want, each[l.key]]);
    }
    // One product with two lots: only the lot inside the window is expiring.
    const mix = await createProduct(request, owner, `RS2-${m}-MIX`, `RS Expiry ${m} MIX`, 9_000);
    await addLot(request, owner, wh, mix.id, `RS2-${m}-MIX-a`, 300, 3, dayKey(addDays(T, 5)));
    await addLot(request, owner, wh, mix.id, `RS2-${m}-MIX-b`, 300, 7, "2099-12-31");
    each.MIX = ready({ units: 10, value: 3_000, expiringUnits: 3, expiringValue: 900 });
    ids.MIX = mix.id;
    want = sumRows([want, each.MIX]);

    await waitReady(request, owner, wh, TODAY, want, "all seven lots");
    expect(want.expiringUnits, "E10 + E0 + E29 + MIX's 3").toBe(4 + 2 + 1 + 3);
    const rows = await readyRows(request, owner, wh, "GROUP_TYPE_PRODUCT", TODAY, Object.values(ids));
    for (const [k, id] of Object.entries(ids)) expectReady(rows[id], each[k], `${k}'s row`);

    // Ranked by expiring_units: E10 (4), MIX (3), E0 (2), E29 (1), then every product on hand with none expiring
    // (still listed: something is on hand), id DESC.
    const zeros = ["E40", "EX", "E30"].map((k) => ids[k]).sort().reverse();
    const s = await readySearch(request, owner, wh, { group: "GROUP_TYPE_PRODUCT", filters: TODAY, field: "expiring_units" });
    expect(s.keys, "by expiring_units DESC").toEqual([ids.E10, ids.MIX, ids.E0, ids.E29, ...zeros]);
    const v = await readySearch(request, owner, wh, { group: "GROUP_TYPE_PRODUCT", filters: TODAY, field: "expiring_value" });
    expect(v.keys, "by expiring_value DESC").toEqual([ids.E10, ids.MIX, ids.E0, ids.E29, ...zeros]);
  });

  test("3. DAILY over the last 7 days (live): days before the first stock are zero, today is the position; a day after today is zero", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS3${m}`, `RS daily ${m}`);
    const p = await createProduct(request, owner, `RS3-${m}`, `RS Daily ${m}`, 2_000);
    await addLot(request, owner, wh, p.id, `RS3-${m}`, 500, 10);
    const pos = ready({ units: 10, value: 5_000 });
    await waitReady(request, owner, wh, TODAY, pos, "the lot");

    const week = Array.from({ length: 7 }, (_, i) => dayKey(addDays(T, i - 6)));
    const F = [range(week[0], TK)];
    const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, week);
    for (const d of week.slice(0, 6)) expectReady(rows[d], ready(), `${d}: the shelf was empty (the warehouse is new)`);
    expectReady(rows[TK], pos, `${TK}: today's position`);
    expectReady(await readySummary(request, owner, wh, F), pos, "SUMMARY over the week = the position on its last day");
    // A range ending yesterday reads yesterday: nothing.
    const toYesterday = [range(week[0], week[5])];
    expectReady(await readySummary(request, owner, wh, toYesterday), ready(), "SUMMARY of a range ending yesterday");
    const s = await readySearch(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: F, field: "units" });
    expect(s.keys, "only the days with stock are listed").toEqual([TK]);

    // A range reaching into the future: the days after today are all zero; SUMMARY reads today, not the range's end.
    const ahead = [1, 2, 3].map((n) => dayKey(addDays(T, n)));
    const FF = [range(dayKey(addDays(T, -3)), ahead[2])];
    const fut = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", FF, [TK, ...ahead]);
    expectReady(fut[TK], pos, "today, in a range ending in 3 days");
    for (const d of ahead) expectReady(fut[d], ready(), `${d}: after today, all zero`);
    expectReady(await readySummary(request, owner, wh, FF), pos, "SUMMARY of a range ending in the future = today");
    const sf = await readySearch(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: FF, field: "units" });
    expect(sf.keys, "no future day is listed").toEqual([TK]);

    // WEEKLY: this week (its last day is after today) reads today; last week reads its Sunday: nothing then.
    const monday = mondayOf(T);
    const FW = [range(dayKey(addDays(monday, -7)), ahead[2])];
    const weekKeys = [dayKey(addDays(monday, -7)), dayKey(monday)];
    const nextMonday = dayKey(addDays(monday, 7));
    if (ahead[2] >= nextMonday) weekKeys.push(nextMonday);
    const weeks = await readyRows(request, owner, wh, "GROUP_TYPE_WEEKLY", FW, weekKeys);
    expectReady(weeks[dayKey(monday)], pos, "this week = today's position");
    expectReady(weeks[weekKeys[0]], ready(), "last week");
    if (weekKeys.length === 3) expectReady(weeks[nextMonday], ready(), "next week (starts after today)");
  });

  test("4. MONTHLY over this month and next: this month = today's position, next month all zero", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS4${m}`, `RS monthly ${m}`);
    const sup = await createSupplier(request, owner, `RS4${m}`, `RS Supplier 4 ${m}`);
    const p = await createProduct(request, owner, `RS4-${m}`, `RS Monthly ${m}`, 3_000);
    await addLot(request, owner, wh, p.id, `RS4-${m}`, 900, 12, dayKey(addDays(T, 20)));
    await createPO(request, owner, wh, sup, [{ productId: p.id, qty: 5, cost: 900 }]);
    const pos = ready({ units: 12, value: 10_800, ongoing: 5, expiringUnits: 12, expiringValue: 10_800 });
    await waitReady(request, owner, wh, TODAY, pos, "a lot and an order");

    const first = new Date(T.getFullYear(), T.getMonth(), 1);
    const next = new Date(T.getFullYear(), T.getMonth() + 1, 1);
    const lastOfNext = new Date(T.getFullYear(), T.getMonth() + 2, 0);
    const F = [range(dayKey(first), dayKey(lastOfNext))];
    const months = await readyRows(request, owner, wh, "GROUP_TYPE_MONTHLY", F, [dayKey(first), dayKey(next)]);
    expectReady(months[dayKey(first)], pos, "this month = today's position (its last day is after today)");
    expectReady(months[dayKey(next)], ready(), "next month (starts after today) = all zero");
    expectReady(await readySummary(request, owner, wh, F), pos, "SUMMARY over the two months = today's position");
    const s = await readySearch(request, owner, wh, { group: "GROUP_TYPE_MONTHLY", filters: F, field: "ongoing" });
    expect(s.keys, "only this month is listed").toEqual([dayKey(first)]);
    // The previous month closed before anything arrived.
    const prev = new Date(T.getFullYear(), T.getMonth() - 1, 1);
    const FP = [range(dayKey(prev), dayKey(T))];
    const two = await readyRows(request, owner, wh, "GROUP_TYPE_MONTHLY", FP, [dayKey(prev), dayKey(first)]);
    expectReady(two[dayKey(prev)], ready(), "last month, at its last day");
    expectReady(two[dayKey(first)], pos, "this month, at today");
    // YEARLY: this year reads today.
    const jan1 = dayKey(new Date(T.getFullYear(), 0, 1));
    const years = await readyRows(request, owner, wh, "GROUP_TYPE_YEARLY", [range(jan1, TK)], [jan1]);
    expectReady(years[jan1], pos, "this year = today's position");
  });

  test("5. PRODUCT search by units DESC: nothing on hand and nothing on order is not listed; ties by product id DESC; limit + has_next", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS5${m}`, `RS ranking ${m}`);
    const other = await createWarehouse(request, owner, `RS5B${m}`, `RS ranking other ${m}`);
    const sup = await createSupplier(request, owner, `RS5${m}`, `RS Supplier 5 ${m}`);
    const mk = (k: string) => createProduct(request, owner, `RS5-${m}-${k}`, `RS Rank ${m} ${k}`, 5_000);
    const top = await mk("TOP");
    const t1 = await mk("T1");
    const t2 = await mk("T2");
    const t3 = await mk("T3");
    const ord = await mk("ORD");
    const gone = await mk("GONE");
    const never = await mk("NEVER");
    const elsewhere = await mk("ELSEWHERE");
    await addLot(request, owner, wh, top.id, `RS5-${m}-TOP`, 100, 10);
    await addLot(request, owner, wh, t1.id, `RS5-${m}-T1`, 120, 5);
    await addLot(request, owner, wh, t2.id, `RS5-${m}-T2`, 300, 5);
    await addLot(request, owner, wh, t3.id, `RS5-${m}-T3`, 50, 5);
    await createPO(request, owner, wh, sup, [{ productId: ord.id, qty: 7, cost: 400 }]);
    await addLot(request, owner, wh, gone.id, `RS5-${m}-GONE`, 200, 4);
    await sell(request, owner, wh, [{ product: rec(gone.id, `RS5-${m}-GONE`, 5_000, 200), qty: 4 }]);
    await addLot(request, owner, other, elsewhere.id, `RS5-${m}-ELSE`, 100, 9);
    const head = ready({ units: 25, value: 1_000 + 600 + 1_500 + 250, ongoing: 7 });
    await waitReady(request, owner, wh, TODAY, head, "the ranking warehouse");

    const ties = [t1.id, t2.id, t3.id].sort().reverse();
    const search = (o: { field?: string; asc?: boolean; offset: number; limit: number; filters?: unknown[] }) =>
      readySearch(request, owner, wh, {
        group: "GROUP_TYPE_PRODUCT",
        filters: o.filters ?? TODAY,
        field: o.field ?? "units",
        asc: o.asc,
        offset: o.offset,
        limit: o.limit,
      });
    let p = await search({ offset: 0, limit: 2 });
    expect(p.keys, "page 1: TOP, then the highest id of the three-way tie").toEqual([top.id, ties[0]]);
    expect(p.hasNext).toBe(true);
    p = await search({ offset: 2, limit: 2 });
    expect(p.keys, "page 2: the rest of the tie, id DESC").toEqual([ties[1], ties[2]]);
    expect(p.hasNext).toBe(true);
    p = await search({ offset: 4, limit: 2 });
    expect(p.keys, "page 3: the product only on order (0 on hand)").toEqual([ord.id]);
    expect(p.hasNext, "the last page has no next").toBe(false);
    const all = [top.id, ...ties, ord.id];
    for (const absent of [gone.id, never.id, elsewhere.id]) expect(all).not.toContain(absent);
    p = await search({ offset: 0, limit: 5 });
    expect(p.keys, "an exactly full page").toEqual(all);
    expect(p.hasNext, "5 keys in a page of 5").toBe(false);
    p = await search({ offset: 0, limit: 4 });
    expect(p.hasNext, "5 keys in a page of 4").toBe(true);
    p = await search({ offset: 5, limit: 2 });
    expect(p.keys, "past the end").toEqual([]);
    expect(p.hasNext).toBe(false);
    p = await search({ asc: true, offset: 0, limit: 25 });
    expect(p.keys, "ASC: ORD (0) first, the tie still id DESC, TOP last").toEqual([ord.id, ...ties, top.id]);
    p = await search({ field: "value", offset: 0, limit: 25 });
    expect(p.keys, "by value: T2 1.500, TOP 1.000, T1 600, T3 250, ORD 0").toEqual([t2.id, top.id, t1.id, t3.id, ord.id]);
    p = await search({ field: "ongoing", offset: 0, limit: 25 });
    expect(p.keys, "by ongoing: ORD, then the zeros id DESC").toEqual([ord.id, ...[top.id, t1.id, t2.id, t3.id].sort().reverse()]);

    // MetricData answers every asked key, all zero for the ones not listed; Σ listed rows = the headline.
    const rows = await readyRows(request, owner, wh, "GROUP_TYPE_PRODUCT", TODAY, [...all, gone.id, never.id, elsewhere.id]);
    for (const id of [gone.id, never.id, elsewhere.id]) expectReady(rows[id], ready(), `unlisted ${id}`);
    expectReady(rows[ord.id], ready({ ongoing: 7 }), "ORD");
    expectReady(rows[t2.id], ready({ units: 5, value: 1_500 }), "T2");
    expectReady(sumRows(all.map((id) => rows[id])), head, "Σ PRODUCT rows = SUMMARY");

    // The product filter narrows the numbers (and the search to that product).
    expectReady(await readySummary(request, owner, wh, [...TODAY, productF(top.id)]), rows[top.id], "SUMMARY filtered to TOP");
    expect((await search({ offset: 0, limit: 25, filters: [...TODAY, productF(top.id)] })).keys).toEqual([top.id]);
    expect((await search({ offset: 0, limit: 25, filters: [...TODAY, productF(never.id)] })).keys).toEqual([]);
    const narrowed = await readyRows(request, owner, wh, "GROUP_TYPE_PRODUCT", [...TODAY, productF(top.id)], [top.id, t2.id]);
    expectReady(narrowed[t2.id], ready(), "T2's key is still answered under a TOP filter, all zero");
    // The other warehouse lists its own product only (its lot's fold is waited for: it was not part of the headline).
    await waitReady(request, owner, other, TODAY, ready({ units: 9, value: 900 }), "the other warehouse");
    const o = await readySearch(request, owner, other, { group: "GROUP_TYPE_PRODUCT", filters: TODAY, field: "units" });
    expect(o.keys).toEqual([elsewhere.id]);
  });

  test("6. ongoing: a draft counts, an edit follows, a void drops it; a partial receipt leaves the remainder; cancelling it puts it back", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS6${m}`, `RS ongoing ${m}`);
    const whB = await createWarehouse(request, owner, `RS6B${m}`, `RS ongoing other ${m}`);
    const sup = await createSupplier(request, owner, `RS6${m}`, `RS Supplier 6 ${m}`);
    const p = await createProduct(request, owner, `RS6-${m}-P`, `RS Ongoing ${m} P`, 2_000);
    const q = await createProduct(request, owner, `RS6-${m}-Q`, `RS Ongoing ${m} Q`, 300, [
      { name: "box", factor: 10, sellPrice: 2_800 },
    ]);
    const box = q.units.find((u) => u.name === "box");
    expect(box, "Q has a box of 10").toBeDefined();
    const prodRows = () => readyRows(request, owner, wh, "GROUP_TYPE_PRODUCT", TODAY, [p.id, q.id]);

    const draft = await createPO(request, owner, wh, sup, [{ productId: p.id, qty: 12, cost: 700 }]);
    await waitReady(request, owner, wh, TODAY, ready({ ongoing: 12 }), "a DRAFT order counts");
    await updatePO(request, owner, draft.id, [{ productId: p.id, qty: 20, cost: 700 }]);
    await waitReady(request, owner, wh, TODAY, ready({ ongoing: 20 }), "the edited quantity");
    await updatePO(request, owner, draft.id, [
      { productId: p.id, qty: 20, cost: 700 },
      { productId: q.id, qty: 2, cost: 0, unitId: box!.id, packCost: 2_000 },
    ]);
    await waitReady(request, owner, wh, TODAY, ready({ ongoing: 40 }), "2 boxes of 10 are 20 base units on their way");
    let r = await prodRows();
    expectReady(r[p.id], ready({ ongoing: 20 }), "P on the draft");
    expectReady(r[q.id], ready({ ongoing: 20 }), "Q: 2 boxes = 20 units");
    await voidPO(request, owner, draft.id);
    await waitReady(request, owner, wh, TODAY, ready(), "the voided order is gone");

    // Another warehouse's order is not this warehouse's.
    await createPO(request, owner, whB, sup, [{ productId: p.id, qty: 9, cost: 700 }]);
    await waitReady(request, owner, whB, TODAY, ready({ ongoing: 9 }), "the other warehouse's order");
    expectReady(await readySummary(request, owner, wh, TODAY), ready(), "this warehouse is unaffected");

    const sent = await createPO(request, owner, wh, sup, [{ productId: p.id, qty: 30, cost: 700 }]);
    await sendPO(request, owner, sent.id);
    await waitReady(request, owner, wh, TODAY, ready({ ongoing: 30 }), "the sent order");
    const rc = await receive(request, owner, sent.id, [{ itemId: sent.items![0].id, qty: 10, batchNumber: `RS6-${m}-1` }]);
    expect((await getPO(request, owner, sent.id)).status).toBe("PO_STATUS_PARTIALLY_RECEIVED");
    await waitReady(request, owner, wh, TODAY, ready({ units: 10, value: 7_000, ongoing: 20 }), "partially received: the remainder");
    await cancelReceipt(request, owner, rc.id);
    expect((await getPO(request, owner, sent.id)).status).toBe("PO_STATUS_SENT");
    await waitReady(request, owner, wh, TODAY, ready({ ongoing: 30 }), "the cancelled receipt puts it back");
    r = await prodRows();
    expectReady(r[p.id], ready({ ongoing: 30 }), "P after the cancel");

    // Received in full: nothing left on its way.
    await receive(request, owner, sent.id, [{ itemId: sent.items![0].id, qty: 30, batchNumber: `RS6-${m}-2` }]);
    await waitReady(request, owner, wh, TODAY, ready({ units: 30, value: 21_000 }), "received in full");
  });

  test("7. a stock transfer: units leave the source warehouse's figures and appear in the destination's", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const whA = await createWarehouse(request, owner, `RS7A${m}`, `RS transfer A ${m}`);
    const whB = await createWarehouse(request, owner, `RS7B${m}`, `RS transfer B ${m}`);
    const p = await createProduct(request, owner, `RS7-${m}`, `RS Transfer ${m}`, 1_500);
    const lot = await addLot(request, owner, whA, p.id, `RS7-${m}`, 800, 20, dayKey(addDays(T, 15)));
    const whole = (n: number) => ready({ units: n, value: n * 800, expiringUnits: n, expiringValue: n * 800 });
    await waitReady(request, owner, whA, TODAY, whole(20), "A before");
    expectReady(await readySummary(request, owner, whB, TODAY), ready(), "B before");

    await transfer(request, owner, whA, whB, [{ batchId: lot, qty: 8 }]);
    await waitReady(request, owner, whA, TODAY, whole(12), "A after sending 8");
    await waitReady(request, owner, whB, TODAY, whole(8), "B after receiving 8");
    expectReady((await readyRows(request, owner, whB, "GROUP_TYPE_PRODUCT", TODAY, [p.id]))[p.id], whole(8), "B's product row");
    expect((await readySearch(request, owner, whB, { group: "GROUP_TYPE_PRODUCT", filters: TODAY, field: "units" })).keys).toEqual([p.id]);

    await transfer(request, owner, whB, whA, [{ batchId: lot, qty: 3 }]);
    await waitReady(request, owner, whA, TODAY, whole(15), "A after 3 came back");
    await waitReady(request, owner, whB, TODAY, whole(5), "B after sending 3 back");
  });

  test("8. a stocktake adjustment and a write-off (RecordMovement) move units on that day", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS8${m}`, `RS stocktake ${m}`);
    const p = await createProduct(request, owner, `RS8-${m}`, `RS Stocktake ${m}`, 2_500);
    const l1 = await addLot(request, owner, wh, p.id, `RS8-${m}-1`, 1_000, 30, dayKey(addDays(T, 10)));
    const l2 = await addLot(request, owner, wh, p.id, `RS8-${m}-2`, 500, 10);
    await waitReady(request, owner, wh, TODAY, ready({ units: 40, value: 35_000, expiringUnits: 30, expiringValue: 30_000 }), "before");

    const ST = "stocktake_iface.v1.StocktakeService";
    const session = (await call<{ session: { id: string } }>(request, owner, `${ST}/StartStocktake`, { name: `RS8 ${m}` }, wh)).session;
    await call(request, owner, `${ST}/AddBatchesToSession`, { sessionId: session.id, batchIds: [l1, l2] }, wh);
    const lines = (await call<{ lines: Array<{ id: string; batchId: string }> }>(request, owner, `${ST}/GetStocktake`, { id: session.id }, wh)).lines;
    const line = (b: string) => lines.find((l) => l.batchId === b)!.id;
    await call(request, owner, `${ST}/RecordCount`, { lineId: line(l1), countedQty: 27 }, wh);
    await call(request, owner, `${ST}/RecordCount`, { lineId: line(l2), countedQty: 8 }, wh);
    await call(
      request,
      owner,
      `${ST}/SetLineDisposition`,
      { lineId: line(l2), disposition: "WRITE_OFF", writeOffKind: "DAMAGED", dispositionNote: "e2e" },
      wh,
    );
    const done = await call<{ movementsWritten?: number }>(request, owner, `${ST}/CompleteStocktake`, { sessionId: session.id }, wh);
    expect(done.movementsWritten, "an ADJUSTMENT and a WRITE_OFF").toBe(2);
    await waitReady(request, owner, wh, TODAY, ready({ units: 35, value: 31_000, expiringUnits: 27, expiringValue: 27_000 }), "after the stocktake");

    await recordMovement(request, owner, wh, l1, -2, "MOVEMENT_TYPE_WRITE_OFF");
    await recordMovement(request, owner, wh, l2, 1, "MOVEMENT_TYPE_ADJUSTMENT");
    const after = ready({ units: 34, value: 25_000 + 4_500, expiringUnits: 25, expiringValue: 25_000 });
    await waitReady(request, owner, wh, TODAY, after, "after a write-off of 2 and an adjustment of +1");
    const F = [range(dayKey(addDays(T, -1)), TK)];
    const days = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, [dayKey(addDays(T, -1)), TK]);
    expectReady(days[TK], after, "today's row");
    expectReady(days[dayKey(addDays(T, -1))], ready(), "yesterday's row");
  });

  test("9. correcting a sold lot's cost (UpdateBatch): metrics/sales cogs and Ready stock value follow the new cost", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS9${m}`, `RS cost ${m}`);
    const p = await createProduct(request, owner, `RS9-${m}`, `RS Cost ${m}`, 5_000);
    const keep = await createProduct(request, owner, `RS9-${m}-K`, `RS Cost ${m} K`, 2_000);
    const lot = await addLot(request, owner, wh, p.id, `RS9-${m}`, 1_000, 50);
    await addLot(request, owner, wh, keep.id, `RS9-${m}-K`, 700, 10);
    await sell(request, owner, wh, [
      { product: rec(p.id, `RS9-${m}`, 5_000, 1_000), qty: 4 },
      { product: rec(keep.id, `RS9-${m}-K`, 2_000, 700), qty: 1 },
    ]);
    await waitSales(request, owner, wh, TODAY, 4 * 1_000 + 700);
    await waitReady(request, owner, wh, TODAY, ready({ units: 55, value: 46 * 1_000 + 9 * 700 }), "before the correction");

    await setLotCost(request, owner, lot, 1_300);
    await waitSales(request, owner, wh, TODAY, 4 * 1_300 + 700);
    await waitReady(request, owner, wh, TODAY, ready({ units: 55, value: 46 * 1_300 + 9 * 700 }), "after the correction");
    const sales = await summaryOf(request, owner, wh, SALES, TODAY);
    expect(sales.profit, "profit = revenue − the corrected cogs").toBe(sales.revenue - (4 * 1_300 + 700));
    const items = await readyRows(request, owner, wh, "GROUP_TYPE_PRODUCT", TODAY, [p.id, keep.id]);
    expectReady(items[p.id], ready({ units: 46, value: 46 * 1_300 }), "the corrected lot's product");
    expectReady(items[keep.id], ready({ units: 9, value: 9 * 700 }), "the other product is untouched");

    // Saving the same cost again changes nothing.
    await setLotCost(request, owner, lot, 1_300);
    await waitSales(request, owner, wh, TODAY, 4 * 1_300 + 700);
  });

  test("11. as_of_unix: about now once a stock change is folded; while one is not, it never claims a time past that change", async ({
    request,
  }) => {
    // Every enqueue kicks the bus, so the unfolded branch rarely fires (counted in the annotation). A fold that STAYS
    // stuck is probed outside the suite with a poisoned outbox row: justmart_e2e_data/logs/t_3cd04c87/asof_stock_poison_probe.py.
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RS11${m}`, `RS as of ${m}`);
    const sup = await createSupplier(request, owner, `RS11${m}`, `RS Supplier 11 ${m}`);
    const p = await createProduct(request, owner, `RS11-${m}`, `RS AsOf ${m}`, 1_000);
    const lot = await addLot(request, owner, wh, p.id, `RS11-${m}`, 100, 50);
    await waitReady(request, owner, wh, TODAY, ready({ units: 50, value: 5_000 }), "the lot");

    let unfolded = 0;
    const steps: Array<{ what: string; act: () => Promise<unknown>; done: (f: Figures) => boolean }> = [];
    for (let i = 1; i <= 3; i++) {
      steps.push({
        what: `write-off ${i}`,
        act: () => recordMovement(request, owner, wh, lot, -1, "MOVEMENT_TYPE_WRITE_OFF"),
        done: (f) => f.units === 50 - i,
      });
    }
    steps.push({
      what: "a new order",
      act: () => createPO(request, owner, wh, sup, [{ productId: p.id, qty: 4, cost: 100 }]),
      done: (f) => f.ongoing === 4,
    });
    for (const s of steps) {
      await s.act();
      const madeBy = Date.now() / 1000; // the change (and its event) were committed before this instant
      const started = Date.now();
      for (;;) {
        const d = await readyData(request, owner, wh, { group: "GROUP_TYPE_SUMMARY", filters: TODAY });
        const now = Date.now() / 1000;
        expect(d.asOf, "as_of_unix is set").toBeGreaterThan(0);
        expect(d.asOf, "as_of never claims a time after the read").toBeLessThanOrEqual(Math.ceil(now) + 1);
        if (!s.done(d.answer.summary!)) {
          unfolded++;
          expect(d.asOf, `${s.what} not folded yet: as_of ${d.asOf} must not pass it (${madeBy})`).toBeLessThanOrEqual(
            Math.ceil(madeBy) + 1,
          );
        } else {
          expect(now - d.asOf, `${s.what} folded: as_of is about now (${show(d.answer.summary)})`).toBeLessThan(3);
          break;
        }
        expect(Date.now() - started, `${s.what} is folded within ${FOLD_TIMEOUT} ms`).toBeLessThan(FOLD_TIMEOUT);
      }
    }
    const grouped = await readyData(request, owner, wh, {
      group: "GROUP_TYPE_PRODUCT",
      filters: TODAY,
      keys: { ids: { ids: [p.id] } },
    });
    expect(Date.now() / 1000 - grouped.asOf, "a grouped read carries as_of too").toBeLessThan(3);
    test.info().annotations.push({ type: "as_of", description: `reads that caught a change before its fold: ${unfolded}` });
  });

  test("extra: a refund with restock puts the units back on the shelf; a money-only refund does not", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RSR${m}`, `RS refund ${m}`);
    const p = await createProduct(request, owner, `RSR-${m}`, `RS Refund ${m}`, 3_000);
    await addLot(request, owner, wh, p.id, `RSR-${m}`, 400, 20);
    const pr = rec(p.id, `RSR-${m}`, 3_000, 400);
    const a = await sell(request, owner, wh, [{ product: pr, qty: 5 }]);
    const b = await sell(request, owner, wh, [{ product: pr, qty: 2 }]);
    await waitReady(request, owner, wh, TODAY, ready({ units: 13, value: 5_200 }), "after two sales");
    await refund(request, owner, a.id, true);
    await waitReady(request, owner, wh, TODAY, ready({ units: 18, value: 7_200 }), "the restocked refund");
    await refund(request, owner, b.id, false);
    // The money-only refund writes no movement: give the bus a moment, then the figures must not have moved.
    await new Promise((r) => setTimeout(r, 2_000));
    expectReady(await readySummary(request, owner, wh, TODAY), ready({ units: 18, value: 7_200 }), "after the money-only refund");
  });

  test("extra: a receipt in boxes is base units at the per-base cost; a supplier return and a replaced receipt move units and ongoing", async ({
    request,
  }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RSX${m}`, `RS returns ${m}`);
    const sup = await createSupplier(request, owner, `RSX${m}`, `RS Supplier X ${m}`);
    const q = await createProduct(request, owner, `RSX-${m}-Q`, `RS Boxes ${m}`, 300, [{ name: "box", factor: 10, sellPrice: 2_800 }]);
    const box = q.units.find((u) => u.name === "box")!;
    // 3 boxes of 10 at 2.000 a box (200 per base unit); receive 2 boxes.
    const po = await createPO(request, owner, wh, sup, [{ productId: q.id, qty: 3, cost: 0, unitId: box.id, packCost: 2_000 }]);
    await sendPO(request, owner, po.id);
    await waitReady(request, owner, wh, TODAY, ready({ ongoing: 30 }), "3 boxes on their way");
    const rc = await receive(request, owner, po.id, [{ itemId: po.items![0].id, qty: 2, batchNumber: `RSX-${m}-1` }]);
    const lot = await getBatch(request, owner, rc.batchIds[0], wh);
    expect(Number(lot.costPrice), "the lot's cost is per base unit").toBe(200);
    await waitReady(request, owner, wh, TODAY, ready({ units: 20, value: 4_000, ongoing: 10 }), "2 boxes received");

    // A supplier return of 1 box: 10 units leave, and the order (ordered − received) awaits them again.
    const ret = await rpc(request, owner, "purchasing_iface.v1.PurchaseReturnService/CreatePurchaseReturn", {
      purchaseOrderId: po.id,
      reason: "stock report e2e",
      lines: [{ purchaseReceiptItemId: rc.itemIds[0], qty: 1 }],
    });
    expect(ret.code, ret.message).toBe("ok");
    const after = await getPO(request, owner, po.id);
    const remainder = (after.items ?? []).reduce((a, i) => a + Number(i.orderedQty ?? 0) - Number(i.receivedQty ?? 0), 0);
    expect(after.status, "the return reopens the order").toBe("PO_STATUS_PARTIALLY_RECEIVED");
    await waitReady(request, owner, wh, TODAY, ready({ units: 10, value: 2_000, ongoing: remainder }), "after returning 1 box");
    expect(remainder, "ordered 30 − received 10").toBe(20);

    // A second order, received then REPLACED by a corrected delivery (4 boxes → 3 boxes).
    const po2 = await createPO(request, owner, wh, sup, [{ productId: q.id, qty: 5, cost: 0, unitId: box.id, packCost: 2_000 }]);
    await sendPO(request, owner, po2.id);
    const rc2 = await receive(request, owner, po2.id, [{ itemId: po2.items![0].id, qty: 4, batchNumber: `RSX-${m}-2` }]);
    await waitReady(request, owner, wh, TODAY, ready({ units: 50, value: 10_000, ongoing: 20 + 10 }), "the second delivery");
    const rep = await rpc(request, owner, "purchasing_iface.v1.PurchaseReceiptService/ReplaceReceipt", {
      id: rc2.id,
      reason: "stock report e2e",
      lines: [{ purchaseOrderItemId: po2.items![0].id, qty: 3, batchNumber: `RSX-${m}-3`, expiryDate: "2099-12-31" }],
    });
    expect(rep.code, rep.message).toBe("ok");
    await waitReady(request, owner, wh, TODAY, ready({ units: 40, value: 8_000, ongoing: 20 + 20 }), "the replaced delivery");
  });

  test("extra: a year-long DAILY / WEEKLY read answers every period and stays fast", async ({ request }) => {
    const owner = await ownerToken(request);
    const m = marker();
    const wh = await createWarehouse(request, owner, `RSY${m}`, `RS year ${m}`);
    const p = await createProduct(request, owner, `RSY-${m}`, `RS Year ${m}`, 3_000);
    await addLot(request, owner, wh, p.id, `RSY-${m}`, 400, 3);
    await waitReady(request, owner, wh, TODAY, ready({ units: 3, value: 1_200 }), "the lot");
    const first = addDays(T, -365);
    const all = Array.from({ length: 366 }, (_, i) => dayKey(addDays(first, i)));
    const F = [range(all[0], TK)];
    // The page builds the periods itself (sorted by period: no search); MetricData takes at most a page of keys.
    const t0 = Date.now();
    for (let i = 0; i < all.length; i += 200) {
      const chunk = all.slice(i, i + 200);
      const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, chunk);
      for (const d of chunk) expectReady(rows[d], d === TK ? ready({ units: 3, value: 1_200 }) : ready(), d);
    }
    const dailyMs = Date.now() - t0;
    const t1 = Date.now();
    const s = await readySearch(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: F, field: "units", limit: 200 });
    const searchMs = Date.now() - t1;
    expect(s.keys).toEqual([TK]);
    test.info().annotations.push({ type: "timing", description: `366 days of DAILY: ${dailyMs} ms; DAILY search: ${searchMs} ms` });
    expect(dailyMs).toBeLessThan(2_000);
  });
});
