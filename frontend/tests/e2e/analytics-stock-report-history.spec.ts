import fs from "node:fs";

import type { APIRequestContext } from "@playwright/test";

import {
  addDays,
  createWarehouse,
  dayKey,
  type Figures,
  ITEMS,
  localStamp,
  marker,
  ownerToken,
  parseDay,
  productF,
  range,
  refund,
  rowsOf,
  SALES,
  salesFigures,
  type SaleRec,
  saleStatus,
  sell,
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
  ready,
  readyRows,
  readySearch,
  readySummary,
  receive,
  sendPO,
  setLotCost,
  voidPO,
  waitReady,
} from "./_stockReport";
import { expect, test } from "./_helpers";

// Analytics revamp, step 4: the Ready stock scenarios that need PAST DAYS, and the upgrade backfill.
//
// A live server books every movement "now", so a history is made the way a real shop's is: on the PREVIOUS version,
// before the stock report tables exist. Three steps (t_3cd04c87 ran them on SQLite):
//
//   1. seed    the previous version's binary on a fresh database; this spec with JUSTMART_STOCK_REPORT_PHASE=seed
//              receives, sells and orders through the real RPCs (in the order the history is to read) and writes a
//              manifest (JUSTMART_STOCK_REPORT_MANIFEST) naming the local time each movement, sale and order is to be
//              dated at.
//   2. date    with that server stopped: python analytics-stock-report-history.backdate.py <manifest> <justmart.db>
//              moves stock_movements.created_at (a lot's PURCHASE; a sale's SALE movements with its completed_at) and
//              purchase_orders.created_at, keeping GORM's text shape. It also drops the sale report's build row so this
//              version rebuilds the sale report from the dated sales too (the previous version already folded them
//              on the seed day); the stock report has no build row yet, which is the upgrade under test.
//   3. verify  this version's binary on the same database. Its first boot must log "rebuilt the stock report tables"
//              once and the second boot must not (JUSTMART_STOCK_REPORT_BOOT_LOGS="<boot 1 log>;<boot 2 log>"); the
//              verify phase runs on the second boot, checks the rebuilt history, then changes it today through the
//              real RPCs (a cost correction, a refund, a receipt, a void, a cancelled receipt) and checks the folds.
//
// Without the phase variable the whole file is skipped. The verify phase is re-runnable on the same seed (a change
// already made by an earlier run is not made again; only the after-state is checked), but only on the seed's day.

const PHASE = process.env.JUSTMART_STOCK_REPORT_PHASE ?? "";
const MANIFEST = process.env.JUSTMART_STOCK_REPORT_MANIFEST ?? "";
const BOOT_LOGS = (process.env.JUSTMART_STOCK_REPORT_BOOT_LOGS ?? "").split(";").filter(Boolean);

type Manifest = {
  seededOn: string;
  marker: string;
  warehouses: Record<string, string>;
  products: Record<string, string>;
  lots: Record<string, string>;
  pos: Record<string, { id: string; itemId: string }>;
  receipts: Record<string, string>;
  sales: Record<string, SaleRec>;
  /** Backdates, as local "YYYY-MM-DD HH:MM:SS". */
  movements: Array<{ batchId: string; type: string; at: string }>;
  saleDates: Array<{ saleId: string; at: string }>;
  poDates: Array<{ poId: string; at: string }>;
};

// ---- the oracle: Ready stock from the card's rule, over a list of dated movements ------------------------------

type Lot = { product: string; cost: number; expiry: string };
type Move = { day: string; lot: string; qty: number };

/** Position at the close of day: units, value, expiring (day <= expiry < day + 30) per the rule; product "" = all. */
function position(lots: Record<string, Lot>, moves: Move[], day: string, product = ""): Figures {
  const out = ready();
  const windowEnd = dayKey(addDays(parseDay(day), 30));
  for (const [id, l] of Object.entries(lots)) {
    if (product && l.product !== product) continue;
    const qty = moves.filter((mv) => mv.lot === id && mv.day <= day).reduce((a, mv) => a + mv.qty, 0);
    if (qty === 0) continue;
    out.units += qty;
    out.value += qty * l.cost;
    if (l.expiry >= day && l.expiry < windowEnd) {
      out.expiringUnits += qty;
      out.expiringValue += qty * l.cost;
    }
  }
  return out;
}

const d = (n: number) => dayKey(addDays(today(), n));
const FAR = "2099-12-31";

/** H3's history (scenario 3 and the expiry window): what the seed makes, dated. */
function h3(M: Manifest): { lots: Record<string, Lot>; moves: Move[] } {
  const P = M.products;
  return {
    lots: {
      A1: { product: P.A, cost: 1_000, expiry: FAR },
      A2: { product: P.A, cost: 1_500, expiry: FAR },
      A3: { product: P.A, cost: 700, expiry: FAR },
      B1: { product: P.B, cost: 300, expiry: d(27) },
      X1: { product: P.X, cost: 50, expiry: d(-3) },
    },
    moves: [
      { day: d(-6), lot: "A1", qty: 20 },
      { day: d(-6), lot: "B1", qty: 6 },
      { day: d(-6), lot: "X1", qty: 2 },
      { day: d(-4), lot: "A1", qty: -5 }, // sold at 00:20 local
      { day: d(-2), lot: "A2", qty: 10 }, // received at 23:50 local
      { day: d(-1), lot: "A1", qty: -15 }, // the shelf sold empty
      { day: d(-1), lot: "A2", qty: -10 },
      { day: d(0), lot: "A3", qty: 4 },
    ],
  };
}

function lastSundayOfWeek(day: string): string {
  const dt = parseDay(day);
  return dayKey(addDays(dt, (7 - dt.getDay()) % 7));
}

test.describe("analytics stock report: history, upgrade backfill and changes to past days", () => {
  test.skip(!PHASE || !MANIFEST, "needs JUSTMART_STOCK_REPORT_PHASE=seed|verify and JUSTMART_STOCK_REPORT_MANIFEST");

  test.describe("seed (run on the PREVIOUS version)", () => {
    test.skip(PHASE !== "seed", "seed phase only");

    test("seed: a week of stock history, a cost to correct, open orders, a receipt to cancel", async ({ request }) => {
      const owner = await ownerToken(request);
      const m = marker();
      const T = today();
      const at = (n: number, h: number, mi: number) => localStamp(addDays(T, n), h, mi);
      const wh: Record<string, string> = {};
      for (const k of ["H3", "H9", "H10", "H10R"]) wh[k] = await createWarehouse(request, owner, `RSH${k}${m}`, `RS history ${k} ${m}`);
      const products: Record<string, string> = {};
      const lots: Record<string, string> = {};
      const pos: Manifest["pos"] = {};
      const receipts: Record<string, string> = {};
      const sales: Record<string, SaleRec> = {};
      const movements: Manifest["movements"] = [];
      const saleDates: Manifest["saleDates"] = [];
      const poDates: Manifest["poDates"] = [];
      const prod = async (k: string, price: number) => {
        products[k] = (await createProduct(request, owner, `RSH-${m}-${k}`, `RS History ${m} ${k}`, price)).id;
        return products[k];
      };
      const rec = (k: string, price: number, cost: number) => ({ id: products[k], sku: `RSH-${m}-${k}`, name: k, price, cost });

      // H3, in the order the history is to read (FEFO must pick the lots it would have).
      await prod("A", 3_000);
      await prod("B", 2_000);
      await prod("X", 1_000);
      lots.A1 = await addLot(request, owner, wh.H3, products.A, `RSH-${m}-A1`, 1_000, 20, FAR);
      movements.push({ batchId: lots.A1, type: "PURCHASE", at: at(-6, 9, 0) });
      lots.B1 = await addLot(request, owner, wh.H3, products.B, `RSH-${m}-B1`, 300, 6, dayKey(addDays(T, 27)));
      movements.push({ batchId: lots.B1, type: "PURCHASE", at: at(-6, 10, 0) });
      lots.X1 = await addLot(request, owner, wh.H3, products.X, `RSH-${m}-X1`, 50, 2, dayKey(addDays(T, -3)));
      movements.push({ batchId: lots.X1, type: "PURCHASE", at: at(-6, 11, 0) });
      sales.sA1 = await sell(request, owner, wh.H3, [{ product: rec("A", 3_000, 1_000), qty: 5 }]);
      saleDates.push({ saleId: sales.sA1.id, at: at(-4, 0, 20) });
      lots.A2 = await addLot(request, owner, wh.H3, products.A, `RSH-${m}-A2`, 1_500, 10, FAR);
      movements.push({ batchId: lots.A2, type: "PURCHASE", at: at(-2, 23, 50) });
      sales.sA2 = await sell(request, owner, wh.H3, [{ product: rec("A", 3_000, 1_000), qty: 25 }]);
      saleDates.push({ saleId: sales.sA2.id, at: at(-1, 12, 0) });
      lots.A3 = await addLot(request, owner, wh.H3, products.A, `RSH-${m}-A3`, 700, 4, FAR); // today

      // H9: a lot sold on two past days, whose cost is corrected after the upgrade.
      await prod("C", 5_000);
      lots.C1 = await addLot(request, owner, wh.H9, products.C, `RSH-${m}-C1`, 2_000, 50, FAR);
      movements.push({ batchId: lots.C1, type: "PURCHASE", at: at(-6, 8, 0) });
      sales.sC1 = await sell(request, owner, wh.H9, [{ product: rec("C", 5_000, 2_000), qty: 3 }]);
      saleDates.push({ saleId: sales.sC1.id, at: at(-3, 14, 0) });
      sales.sC2 = await sell(request, owner, wh.H9, [{ product: rec("C", 5_000, 2_000), qty: 2 }]);
      saleDates.push({ saleId: sales.sC2.id, at: at(-1, 9, 30) });

      // H10: open orders before the upgrade (the backfill books an open order's remainder on its creation day).
      const sup = await createSupplier(request, owner, `RSH${m}`, `RS History Supplier ${m}`);
      await prod("O", 1_500);
      const line = (qty: number) => [{ productId: products.O, qty, cost: 900 }];
      const po1 = await createPO(request, owner, wh.H10, sup, line(30));
      await sendPO(request, owner, po1.id);
      await receive(request, owner, po1.id, [{ itemId: po1.items![0].id, qty: 10, batchNumber: `RSH-${m}-O1` }]);
      pos.PO1 = { id: po1.id, itemId: po1.items![0].id };
      poDates.push({ poId: po1.id, at: at(-5, 10, 0) });
      const po2 = await createPO(request, owner, wh.H10, sup, line(7)); // a draft made today
      pos.PO2 = { id: po2.id, itemId: po2.items![0].id };
      const po3 = await createPO(request, owner, wh.H10, sup, line(11));
      await voidPO(request, owner, po3.id);
      pos.PO3 = { id: po3.id, itemId: po3.items![0].id };
      poDates.push({ poId: po3.id, at: at(-4, 10, 0) });
      const po4 = await createPO(request, owner, wh.H10, sup, line(4));
      await sendPO(request, owner, po4.id);
      await receive(request, owner, po4.id, [{ itemId: po4.items![0].id, qty: 4, batchNumber: `RSH-${m}-O4` }]);
      pos.PO4 = { id: po4.id, itemId: po4.items![0].id };
      poDates.push({ poId: po4.id, at: at(-4, 11, 0) });

      // H10R: a delivery dated 00:15 two days ago, untouched, to be cancelled after the upgrade.
      await prod("R", 1_000);
      const po5 = await createPO(request, owner, wh.H10R, sup, [{ productId: products.R, qty: 6, cost: 400 }]);
      await sendPO(request, owner, po5.id);
      const rc5 = await receive(request, owner, po5.id, [{ itemId: po5.items![0].id, qty: 6, batchNumber: `RSH-${m}-R1` }]);
      pos.PO5 = { id: po5.id, itemId: po5.items![0].id };
      receipts.R5 = rc5.id;
      lots.R1 = rc5.batchIds[0];
      movements.push({ batchId: lots.R1, type: "PURCHASE", at: at(-2, 0, 15) });

      const manifest: Manifest = {
        seededOn: dayKey(T),
        marker: m,
        warehouses: wh,
        products,
        lots,
        pos,
        receipts,
        sales,
        movements,
        saleDates,
        poDates,
      };
      fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
    });
  });

  test.describe("verify (run on THIS version, on its second boot over the seeded database)", () => {
    test.skip(PHASE !== "verify", "verify phase only");

    let M: Manifest;
    test.beforeAll(() => {
      M = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Manifest;
    });
    test.beforeEach(() => {
      test.skip(M.seededOn !== dayKey(today()), `the seed was made on ${M.seededOn}; every date is relative to that day`);
    });

    test("10. the first boot rebuilt the stock report from the history (logged once); the second boot did not", async ({ request }) => {
      expect(BOOT_LOGS.length, "JUSTMART_STOCK_REPORT_BOOT_LOGS names the first and the second boot's log").toBe(2);
      const count = (file: string, msg: string) =>
        fs
          .readFileSync(file, "utf8")
          .split(/\r?\n/)
          .filter((l) => l.includes(`"msg":"${msg}"`)).length;
      expect(count(BOOT_LOGS[0], "rebuilt the stock report tables"), "boot 1 rebuilt the stock report, once").toBe(1);
      expect(count(BOOT_LOGS[1], "rebuilt the stock report tables"), "boot 2 did not rebuild it").toBe(0);
      expect(count(BOOT_LOGS[1], "rebuilt the sale report tables"), "boot 2 did not rebuild the sale report").toBe(0);
      expect(count(BOOT_LOGS[1], "justmart listening"), "boot 2 came up").toBe(1);

      // History appears: the ledger of every day before the upgrade, exactly.
      const owner = await ownerToken(request);
      const { lots, moves } = h3(M);
      const F = [range(d(-7), d(-1))];
      expectReady(await readySummary(request, owner, M.warehouses.H3, F), position(lots, moves, d(-1)), "H3 at the close of yesterday");
      const rows = await readyRows(request, owner, M.warehouses.H3, "GROUP_TYPE_PRODUCT", [range(d(-7), d(-4))], [M.products.A, M.products.B, M.products.X]);
      for (const k of ["A", "B", "X"]) {
        expectReady(rows[M.products[k]], position(lots, moves, d(-4), M.products[k]), `H3 product ${k} on ${d(-4)}`);
      }
      // The order history before the upgrade (scenario 6's test checks it day by day): booked, not lost.
      const po1 = await getPO(request, owner, M.pos.PO1.id);
      if (Number(po1.items![0].receivedQty ?? 0) === 10) {
        expectReady(
          await readySummary(request, owner, M.warehouses.H10, [range(d(-7), d(-1))]),
          ready({ ongoing: 20 }),
          "H10 yesterday: PO1's remainder",
        );
      }
    });

    test("3. DAILY over the last 7 days: each day is the position at its close; a day with no movement repeats the day before", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H3;
      const { lots, moves } = h3(M);
      const days = Array.from({ length: 8 }, (_, i) => d(i - 7));
      const F = [range(days[0], d(0))];
      const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, days);
      for (const day of days) expectReady(rows[day], position(lots, moves, day), `H3 ${day}`);
      // The rule's consequences, spelled out on the rebuilt figures.
      expectReady(rows[d(-5)], rows[d(-6)], `${d(-5)} (no movement) repeats ${d(-6)}`);
      expectReady(rows[d(-3)], rows[d(-4)], `${d(-3)} (no movement) repeats ${d(-4)}`);
      expect(rows[d(-7)].units, `${d(-7)}: before the first lot, the shelf was empty`).toBe(0);
      expect(rows[d(-5)].units, "the 00:20 sale is on its own local day, not the day before").toBe(28);
      expect(rows[d(-4)].units).toBe(23);
      expectReady(
        await readySummary(request, owner, wh, [...F, productF(M.products.A)]),
        position(lots, moves, d(0), M.products.A),
        "A today (sold empty yesterday, 4 new)",
      );
      const aYesterday = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", [...F, productF(M.products.A)], [d(-1)]);
      expectReady(aYesterday[d(-1)], ready(), "A yesterday: the shelf was empty, so zero");

      // The expiry window moves with the position day: B (expiry today+27) enters it two days ago; X (expiry
      // three days ago) leaves it the day after, but stays on hand.
      const b = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", [...F, productF(M.products.B)], days);
      const x = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", [...F, productF(M.products.X)], days);
      for (const day of days.slice(1)) {
        expectReady(b[day], position(lots, moves, day, M.products.B), `B on ${day}`);
        expectReady(x[day], position(lots, moves, day, M.products.X), `X on ${day}`);
      }
      expect(b[d(-3)].expiringUnits, "B on today−3: expiry today+27 is not < today−3+30").toBe(0);
      expect(b[d(-2)].expiringUnits, "B on today−2: inside the window").toBe(6);
      expect(x[d(-3)].expiringUnits, "X on its expiry day: still expiring (that day included)").toBe(2);
      expect(x[d(-2)].expiringUnits, "X the day after its expiry: expired, not expiring").toBe(0);
      expect(x[d(-2)].units, "X the day after its expiry: still on hand").toBe(2);

      // The search lists the days with something on hand, ranked by the position; the key DESC breaks ties.
      const s = await readySearch(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: F, field: "units" });
      const want = days
        .filter((day) => position(lots, moves, day).units > 0)
        .sort((p, q) => position(lots, moves, q).units - position(lots, moves, p).units || (p < q ? 1 : -1));
      expect(s.keys, "DAILY by units DESC").toEqual(want);
      expect(s.keys).not.toContain(d(-7));

      // A week reads its last day (or today); a range ending yesterday reads yesterday.
      const weeks = [...new Set(days.map((day) => dayKey(addDays(parseDay(day), -((parseDay(day).getDay() + 6) % 7)))))];
      const wrows = await readyRows(request, owner, wh, "GROUP_TYPE_WEEKLY", F, weeks);
      for (const w of weeks) {
        const close = [lastSundayOfWeek(w), d(0)].sort()[0];
        expectReady(wrows[w], position(lots, moves, close), `the week of ${w}, at ${close}`);
      }
      expectReady(await readySummary(request, owner, wh, [range(days[0], d(-1))]), position(lots, moves, d(-1)), "a range ending yesterday");
      const first = dayKey(new Date(today().getFullYear(), today().getMonth(), 1));
      const month = await readyRows(request, owner, wh, "GROUP_TYPE_MONTHLY", [range(days[0], d(-1))], [first]);
      expectReady(month[first], position(lots, moves, d(-1)), "this month, in a range ending yesterday");

      // PRODUCT search over a range ending yesterday: A (empty, nothing on order) is not listed; today it is.
      const py = await readySearch(request, owner, wh, { group: "GROUP_TYPE_PRODUCT", filters: [range(days[0], d(-1))], field: "units" });
      expect(py.keys, "yesterday: B (6), X (2)").toEqual([M.products.B, M.products.X]);
      const pt = await readySearch(request, owner, wh, { group: "GROUP_TYPE_PRODUCT", filters: F, field: "units" });
      expect(pt.keys, "today: B (6), A (4), X (2)").toEqual([M.products.B, M.products.A, M.products.X]);
    });

    test("9. correcting a sold lot's cost: metrics/sales cogs of the past sale days (and a refund's day) change; stock value changes on every day", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H9;
      const lotId = M.lots.C1;
      const s1 = M.sales.sC1;
      const s2 = M.sales.sC2;
      const D1 = d(-3);
      const D2 = d(-1);
      const T0 = d(0);
      const F = [range(d(-6), T0)];
      const days = [d(-6), d(-4), D1, d(-2), D2, T0];
      const cogsByDay = async (metric: string) => {
        const rows = await rowsOf(request, owner, wh, metric, "GROUP_TYPE_DAILY", F, [D1, D2, T0]);
        return { [D1]: rows[D1].cogs, [D2]: rows[D2].cogs, [T0]: rows[T0].cogs };
      };
      const stock = (cost: number, refunded: boolean) => {
        const lots = { C1: { product: M.products.C, cost, expiry: FAR } };
        const moves: Move[] = [
          { day: d(-6), lot: "C1", qty: 50 },
          { day: D1, lot: "C1", qty: -3 },
          { day: D2, lot: "C1", qty: -2 },
          ...(refunded ? [{ day: T0, lot: "C1", qty: 2 }] : []),
        ];
        return (day: string) => position(lots, moves, day);
      };

      const corrected = Number((await getBatch(request, owner, lotId)).costPrice) === 2_600;
      if (!corrected) {
        // As rebuilt at boot: the past sales at the lot's cost on their own days.
        expect(await cogsByDay(SALES)).toEqual({ [D1]: 6_000, [D2]: 4_000, [T0]: 0 });
        expect(await cogsByDay(ITEMS)).toEqual({ [D1]: 6_000, [D2]: 4_000, [T0]: 0 });
        expectReady(
          (await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", [range(D1, D1)], [D1]))[D1],
          salesFigures([{ sale: s1 }]),
          `${D1}: the dated sale, rebuilt`,
        );
        if ((await saleStatus(request, owner, s2.id)) === "SALE_STATUS_COMPLETED") {
          const pre = stock(2_000, false);
          const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, days);
          for (const day of days) expectReady(rows[day], pre(day), `stock ${day} before`);
          // Refund the second sale today (restocked): its cost leaves today's cogs.
          await refund(request, owner, s2.id, true);
        }
        await expect
          .poll(() => cogsByDay(SALES), { message: "the refund lands today", timeout: FOLD_TIMEOUT })
          .toEqual({ [D1]: 6_000, [D2]: 4_000, [T0]: -4_000 });
        await waitReady(request, owner, wh, [range(T0, T0)], stock(2_000, true)(T0), "the restocked refund");
        await setLotCost(request, owner, lotId, 2_600);
      }
      const want = { [D1]: 3 * 2_600, [D2]: 2 * 2_600, [T0]: -2 * 2_600 };
      await expect.poll(() => cogsByDay(SALES), { message: "metrics/sales cogs at the new cost", timeout: FOLD_TIMEOUT }).toEqual(want);
      await expect.poll(() => cogsByDay(ITEMS), { message: "metrics/sales/items cogs at the new cost", timeout: FOLD_TIMEOUT }).toEqual(want);
      const sales = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [D1, D2]);
      expect(sales[D1].profit, `${D1}: profit = revenue − the corrected cogs`).toBe(s1.total - 3 * 2_600);
      expect(sales[D2].revenue, `${D2}: the revenue did not change`).toBe(s2.total);
      expect((await summaryOf(request, owner, wh, SALES, F)).cogs, "the range nets the refund out").toBe(3 * 2_600);
      const post = stock(2_600, true);
      const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, days);
      for (const day of days) expectReady(rows[day], post(day), `stock ${day} at the corrected cost`);
    });

    test("6. ongoing after the upgrade: an open order's remainder is booked on its creation day; later changes land today", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H10;
      const days = [d(-6), d(-5), d(-4), d(-1), d(0)];
      const F = [range(d(-6), d(0))];
      const po1 = await getPO(request, owner, M.pos.PO1.id);
      const received = Number(po1.items![0].receivedQty ?? 0);
      if (received === 10) {
        const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, days);
        expectReady(rows[d(-6)], ready(), "before the first order");
        for (const day of [d(-5), d(-4), d(-1)]) {
          expectReady(rows[day], ready({ ongoing: 20 }), `${day}: PO1's remainder, booked on its creation day (the voided and the received orders are not)`);
        }
        expectReady(rows[d(0)], ready({ units: 14, value: 14 * 900, ongoing: 27 }), "today: received stock, and PO1 + the new draft");
        await receive(request, owner, M.pos.PO1.id, [{ itemId: M.pos.PO1.itemId, qty: 5, batchNumber: `RSH-${M.marker}-O1b` }]);
      }
      if ((await getPO(request, owner, M.pos.PO2.id)).status !== "PO_STATUS_VOIDED") {
        await waitReady(request, owner, wh, [range(d(0), d(0))], ready({ units: 19, value: 19 * 900, ongoing: 22 }), "5 more of PO1 today");
        await voidPO(request, owner, M.pos.PO2.id);
      }
      await waitReady(request, owner, wh, [range(d(0), d(0))], ready({ units: 19, value: 19 * 900, ongoing: 15 }), "the draft voided today");
      const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, days);
      expectReady(rows[d(-1)], ready({ ongoing: 20 }), "yesterday did not change");
      expectReady(rows[d(-5)], ready({ ongoing: 20 }), "the creation day did not change");
    });

    test("cancelling a delivery dated 00:15 two days ago takes it off every day (the fold reads the movement's own local day)", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H10R;
      const days = [d(-3), d(-2), d(-1), d(0)];
      const F = [range(d(-3), d(0))];
      if ((await getPO(request, owner, M.pos.PO5.id)).status === "PO_STATUS_RECEIVED") {
        const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, days);
        expectReady(rows[d(-3)], ready(), "the day before the delivery");
        for (const day of days.slice(1)) expectReady(rows[day], ready({ units: 6, value: 2_400 }), `${day}: the 00:15 delivery`);
        await cancelReceipt(request, owner, M.receipts.R5);
      }
      await waitReady(request, owner, wh, [range(d(0), d(0))], ready({ ongoing: 6 }), "the order awaits it again, from today");
      const rows = await readyRows(request, owner, wh, "GROUP_TYPE_DAILY", F, days);
      for (const day of days.slice(0, 3)) expectReady(rows[day], ready(), `${day}: no stock, nothing on order`);
      expectReady(rows[d(0)], ready({ ongoing: 6 }), "today");
      expect(
        (await readySearch(request, owner, wh, { group: "GROUP_TYPE_PRODUCT", filters: [range(d(-3), d(-1))], field: "units" })).keys,
        "yesterday lists nothing",
      ).toEqual([]);
      test.info().annotations.push({
        type: "db check",
        description: `no stock_daily_reports row may remain for lot ${M.lots.R1} (checked outside the spec)`,
      });
    });
  });
});
