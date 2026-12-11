import fs from "node:fs";

import type { APIRequestContext } from "@playwright/test";

import {
  addDays,
  addStock,
  createCustomer,
  createStockedProduct,
  createWarehouse,
  dayKey,
  type Figures,
  ITEM_FIELDS,
  itemFigures,
  ITEMS,
  localStamp,
  marker,
  me,
  metricSearch,
  ownerToken,
  parseDay,
  type ProductRec,
  range,
  refund,
  rowsOf,
  SALES,
  SALES_FIELDS,
  salesFigures,
  type SaleRec,
  saleStatus,
  sell,
  show,
  summaryOf,
  today,
  zero,
} from "./_saleReport";
import { expect, test } from "./_helpers";

// Analytics revamp, step 3: the sale report scenarios that need PAST DAYS, and the upgrade backfill.
//
// A live server books every sale "now", so a history is made the way a real shop's is: on the PREVIOUS version,
// before the report tables exist. The run has three steps (both engines were run this way for t_385bfd3a):
//
//   1. seed    the previous version's binary on a fresh database; this spec with
//              JUSTMART_SALE_REPORT_PHASE=seed sells through the real RPCs and writes a manifest
//              (JUSTMART_SALE_REPORT_MANIFEST) naming, per sale, the local time it is to be dated at.
//   2. date    with that server stopped, move each sale's completed_at / refunded_at to the manifest's time:
//              SQLite  python analytics-sale-report-history.backdate.py <manifest> <justmart.db>
//                      (keeps the text shape GORM writes, offset included)
//              Postgres python analytics-sale-report-history.backdate-pg.py <manifest> > backdate.sql, then psql < it
//   3. verify  this version's binary on the same database: its first boot migrates 00067 and rebuilds the report
//              from that history (log "rebuilt the sale report tables", once; a second boot must not log it).
//              JUSTMART_SALE_REPORT_PHASE=verify checks the history is there, then refunds some of it today
//              through the till's RefundSale and checks the event-fed report moves.
//
// Without the phase variable the whole file is skipped. The verify phase is re-runnable on the same seed (a sale
// already refunded by an earlier run is not refunded again; only the after-state is checked), but only on the day
// the seed was made, since every date is relative to it.

const PHASE = process.env.JUSTMART_SALE_REPORT_PHASE ?? "";
const MANIFEST = process.env.JUSTMART_SALE_REPORT_MANIFEST ?? "";
const FOLD_TIMEOUT = 15_000;

type Backdate = { saleId: string; completedAt: string; refundedAt?: string };
type Manifest = {
  seededOn: string;
  marker: string;
  ownerId: string;
  warehouses: Record<string, string>;
  products: Record<string, ProductRec>;
  customer: string;
  sales: Record<string, SaleRec>;
  /** The local day (YYYY-MM-DD) each sale is booked on once dated, and the refund's day for those refunded before the upgrade. */
  bookedOn: Record<string, { completed: string; refunded?: string }>;
  backdate: Backdate[];
};

function readManifest(): Manifest {
  return JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Manifest;
}

function expectFigures(actual: Figures | undefined, expected: Figures, what: string) {
  expect(actual, `${what}: ${show(actual)} vs expected ${show(expected)}`).toEqual(expected);
}

/** The most recent Sunday strictly before day. */
function lastSunday(day: Date): Date {
  return addDays(day, -(day.getDay() === 0 ? 7 : day.getDay()));
}

test.describe("analytics sale report: history, upgrade backfill and refunds on a later day", () => {
  test.skip(!PHASE || !MANIFEST, "needs JUSTMART_SALE_REPORT_PHASE=seed|verify and JUSTMART_SALE_REPORT_MANIFEST");

  test.describe("seed (run on the PREVIOUS version)", () => {
    test.skip(PHASE !== "seed", "seed phase only");

    test("seed: sales to be dated into the past, one refunded before the upgrade", async ({ request }) => {
      const owner = await ownerToken(request);
      const m = marker();
      const T = today();
      const D = addDays(T, -2); // scenario 1: day D, refunded on D+2 = today
      const Y = addDays(T, -1); // scenario 2: 00:30 on Y
      const Su = lastSunday(T); // scenario 7

      const wh: Record<string, string> = {};
      for (const name of ["H1", "H2", "H7", "H10", "H11"]) {
        wh[name] = await createWarehouse(request, owner, `SRH${name}${m}`, `SR history ${name} ${m}`);
      }
      const products: Record<string, ProductRec> = {};
      products.PA = await createStockedProduct(request, owner, wh.H1, `SRH-${m}-A`, `SR History ${m} A`, 3_000, 1_000);
      products.PB = await createStockedProduct(request, owner, wh.H1, `SRH-${m}-B`, `SR History ${m} B`, 5_000, 2_000);
      const { PA, PB } = products;
      for (const name of ["H2", "H7", "H10", "H11"]) {
        await addStock(request, owner, wh[name], PA.id, `SRH-${m}-A-${name}`, 1_000, 100);
        await addStock(request, owner, wh[name], PB.id, `SRH-${m}-B-${name}`, 2_000, 100);
      }
      const customer = await createCustomer(request, owner, `SR History K ${m}`);

      const sales: Record<string, SaleRec> = {};
      const bookedOn: Manifest["bookedOn"] = {};
      const backdate: Backdate[] = [];
      const at = (key: string, sale: SaleRec, day: Date, h: number, mi: number) => {
        sales[key] = sale;
        bookedOn[key] = { completed: dayKey(day) };
        backdate.push({ saleId: sale.id, completedAt: localStamp(day, h, mi) });
      };

      // Scenario 1 (H1): two sales on D.
      at("S1a", await sell(request, owner, wh.H1, [{ product: PA, qty: 2 }]), D, 9, 15);
      at(
        "S1b",
        await sell(request, owner, wh.H1, [{ product: PB, qty: 1 }], { customerId: customer, fee: 1_000, cartDiscount: 200 }),
        D,
        16,
        40,
      );
      // Scenario 2 (H2): 00:30 on Y, and 23:50 on the day before.
      at("S2a", await sell(request, owner, wh.H2, [{ product: PA, qty: 1 }]), Y, 0, 30);
      at("S2b", await sell(request, owner, wh.H2, [{ product: PA, qty: 2 }]), addDays(Y, -1), 23, 50);
      // Scenario 7 (H7): Monday, Saturday, SUNDAY of one week, and the Monday after (00:20).
      at("S7b", await sell(request, owner, wh.H7, [{ product: PB, qty: 1 }], { customerId: customer }), addDays(Su, -6), 8, 0);
      at("S7c", await sell(request, owner, wh.H7, [{ product: PA, qty: 3 }]), addDays(Su, -1), 19, 0);
      at("S7a", await sell(request, owner, wh.H7, [{ product: PA, qty: 1 }]), Su, 13, 0);
      at("S7d", await sell(request, owner, wh.H7, [{ product: PB, qty: 2 }]), addDays(Su, 1), 0, 20);
      // Scenario 10 (H10): a sale refunded BEFORE the upgrade (today-3, refund today-1), and one sold today.
      const s10r = await sell(request, owner, wh.H10, [{ product: PA, qty: 1 }, { product: PB, qty: 1 }]);
      await refund(request, owner, s10r.id, true);
      sales.S10r = s10r;
      bookedOn.S10r = { completed: dayKey(addDays(T, -3)), refunded: dayKey(Y) };
      backdate.push({ saleId: s10r.id, completedAt: localStamp(addDays(T, -3), 10, 0), refundedAt: localStamp(Y, 11, 0) });
      sales.S10t = await sell(request, owner, wh.H10, [{ product: PB, qty: 1 }]);
      bookedOn.S10t = { completed: dayKey(T) };
      // Scenario 11 (H11): yesterday's sales, refunded today after the upgrade (restock / money-only).
      at("S11a", await sell(request, owner, wh.H11, [{ product: PA, qty: 2 }], { fee: 500 }), Y, 10, 0);
      at("S11b", await sell(request, owner, wh.H11, [{ product: PB, qty: 1 }], { cartDiscount: 300 }), Y, 11, 0);

      const manifest: Manifest = {
        seededOn: dayKey(T),
        marker: m,
        ownerId: await me(request, owner),
        warehouses: wh,
        products,
        customer,
        sales,
        bookedOn,
        backdate,
      };
      fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
    });
  });

  test.describe("verify (run on THIS version, after its first boot on the seeded database)", () => {
    test.skip(PHASE !== "verify", "verify phase only");

    let M: Manifest;
    let T: Date;
    test.beforeAll(() => {
      M = readManifest();
      T = today();
    });
    test.beforeEach(() => {
      test.skip(M.seededOn !== dayKey(T), `the seed was made on ${M.seededOn}; every date is relative to that day`);
    });

    const S = (k: string) => M.sales[k];
    const booked = (k: string) => M.bookedOn[k];

    async function stillCompleted(request: APIRequestContext, owner: string, key: string): Promise<boolean> {
      return (await saleStatus(request, owner, S(key).id)) === "SALE_STATUS_COMPLETED";
    }

    /** Wait until both report tables hold exactly these sale parts on day (the Sales row and the Product sales row). */
    async function waitForDay(
      request: APIRequestContext,
      owner: string,
      wh: string,
      day: string,
      parts: Array<{ sale: SaleRec; sign?: number }>,
    ): Promise<number> {
      const t0 = Date.now();
      const F = [range(day, day)];
      await expect
        .poll(
          async () => ({
            sales: (await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [day]))[day],
            items: (await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_DAILY", F, [day]))[day],
          }),
          { message: `${day} in ${wh} reaches the expected figures`, timeout: FOLD_TIMEOUT },
        )
        .toEqual({ sales: salesFigures(parts), items: itemFigures(parts) });
      return Date.now() - t0;
    }

    test("10. the first boot of this version rebuilt the report from the history made before it", async ({ request }) => {
      const owner = await ownerToken(request);
      // H10: refunded before the upgrade (+ on its day, − on the refund's day), and a sale made today by the old version.
      const r = S("S10r");
      const t = S("S10t");
      const dIn = booked("S10r").completed;
      const dBack = booked("S10r").refunded!;
      const dToday = dayKey(T);
      const between = dayKey(addDays(parseDay(dIn), 1));
      const F = [range(dIn, dToday)];
      const rows = await rowsOf(request, owner, M.warehouses.H10, SALES, "GROUP_TYPE_DAILY", F, [dIn, between, dBack, dToday]);
      expectFigures(rows[dIn], salesFigures([{ sale: r }]), `H10 ${dIn}: the sale refunded later still counts on its own day`);
      expectFigures(rows[between], zero(SALES_FIELDS), `H10 ${between}`);
      expectFigures(rows[dBack], salesFigures([{ sale: r, sign: -1 }]), `H10 ${dBack}: the pre-upgrade refund`);
      expectFigures(rows[dToday], salesFigures([{ sale: t }]), `H10 ${dToday}: sold today by the previous version`);
      expectFigures(await summaryOf(request, owner, M.warehouses.H10, SALES, F), salesFigures([{ sale: t }]), "H10 headline");
      const items = await rowsOf(request, owner, M.warehouses.H10, ITEMS, "GROUP_TYPE_PRODUCT", F, [
        M.products.PA.id,
        M.products.PB.id,
      ]);
      expectFigures(items[M.products.PA.id], zero(ITEM_FIELDS), "H10 items A (sold and refunded)");
      expectFigures(items[M.products.PB.id], itemFigures([{ sale: t }], M.products.PB.id), "H10 items B");

      // H7: the whole week of history (nothing in it is refunded later).
      const h7 = ["S7a", "S7b", "S7c", "S7d"];
      for (const k of h7) {
        const day = booked(k).completed;
        const got = await rowsOf(request, owner, M.warehouses.H7, SALES, "GROUP_TYPE_DAILY", [range(day, day)], [day]);
        expectFigures(got[day], salesFigures([{ sale: S(k) }]), `H7 ${k} on ${day}`);
      }
      // H1 / H2 / H11 before a refund of this run touches them (skipped on a re-run).
      for (const [wh, keys] of [
        ["H1", ["S1a", "S1b"]],
        ["H2", ["S2a", "S2b"]],
        ["H11", ["S11a", "S11b"]],
      ] as const) {
        if (!(await stillCompleted(request, owner, keys[0]))) continue;
        for (const k of keys) {
          const day = booked(k).completed;
          const sameDay = keys.filter((o) => booked(o).completed === day).map((o) => ({ sale: S(o) }));
          const got = await rowsOf(request, owner, M.warehouses[wh], SALES, "GROUP_TYPE_DAILY", [range(day, day)], [day]);
          expectFigures(got[day], salesFigures(sameDay), `${wh} ${k} on ${day}`);
        }
      }
    });

    test("1. two sales on day D, one refunded on D+2: D keeps both, D+1 is zero, D+2 is negative, SUMMARY nets it out", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H1;
      const a = S("S1a");
      const b = S("S1b");
      const D = booked("S1a").completed;
      expect(booked("S1b").completed).toBe(D);
      const D1 = dayKey(addDays(parseDay(D), 1));
      const D2 = dayKey(addDays(parseDay(D), 2));
      expect(D2, "D+2 is today").toBe(dayKey(T));
      const F = [range(D, D2)];
      const daily = () => rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [D, D1, D2]);

      if (await stillCompleted(request, owner, "S1a")) {
        const before = await daily();
        expectFigures(before[D], salesFigures([{ sale: a }, { sale: b }]), `${D} before the refund`);
        expectFigures(before[D2], zero(SALES_FIELDS), `${D2} before the refund`);
        await refund(request, owner, a.id, true);
      }
      await waitForDay(request, owner, wh, D2, [{ sale: a, sign: -1 }]);

      const after = await daily();
      expectFigures(after[D], salesFigures([{ sale: a }, { sale: b }]), `${D}: a past day never changes`);
      expectFigures(after[D1], zero(SALES_FIELDS), `${D1}: present, all zero`);
      expectFigures(after[D2], salesFigures([{ sale: a, sign: -1 }]), `${D2}: the whole refunded sale, negative`);
      expect(after[D2].revenue).toBeLessThan(0);
      const head = await summaryOf(request, owner, wh, SALES, F);
      expectFigures(head, salesFigures([{ sale: b }]), "SUMMARY nets the refund out");
      expectFigures(
        {
          revenue: after[D].revenue + after[D1].revenue + after[D2].revenue,
          cogs: after[D].cogs + after[D1].cogs + after[D2].cogs,
          profit: after[D].profit + after[D1].profit + after[D2].profit,
          salesCount: after[D].salesCount + after[D1].salesCount + after[D2].salesCount,
          serviceFee: after[D].serviceFee + after[D1].serviceFee + after[D2].serviceFee,
          discount: after[D].discount + after[D1].discount + after[D2].discount,
        },
        head,
        "Σ days = SUMMARY",
      );

      // Product sales the same way: A +2 on D, −2 on D+2; B untouched.
      const PA = M.products.PA.id;
      const PB = M.products.PB.id;
      const itemDays = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_DAILY", F, [D, D1, D2]);
      expectFigures(itemDays[D], itemFigures([{ sale: a }, { sale: b }]), `items ${D}`);
      expectFigures(itemDays[D1], zero(ITEM_FIELDS), `items ${D1}`);
      expectFigures(itemDays[D2], itemFigures([{ sale: a, sign: -1 }]), `items ${D2}`);
      const byProduct = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_PRODUCT", F, [PA, PB]);
      expectFigures(byProduct[PA], zero(ITEM_FIELDS), "items A over D..D+2 (sold, then refunded)");
      expectFigures(byProduct[PB], itemFigures([{ sale: b }]), "items B over D..D+2");
      // The walk-in row nets to zero but is still answered.
      const byCustomer = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_CUSTOMER", F, ["", M.customer]);
      expectFigures(byCustomer[""], zero(SALES_FIELDS), 'walk-in "" over D..D+2');
      expectFigures(byCustomer[M.customer], salesFigures([{ sale: b }]), "the customer's row");

      // The search lists only days with rows: D and D+2, ranked by revenue (DESC: D first; ASC: D+2 first).
      const desc = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: F, metric: SALES, field: "revenue" });
      expect(desc.keys).toEqual([D, D2]);
      const asc = await metricSearch(request, owner, wh, {
        group: "GROUP_TYPE_DAILY",
        filters: F,
        metric: SALES,
        field: "revenue",
        sortType: "SORT_TYPE_ASC",
      });
      expect(asc.keys).toEqual([D2, D]);
    });

    test("2. a sale completed at local 00:30 is on that local day, not the previous one (rebuild and fold)", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H2;
      const early = S("S2a"); // Y 00:30
      const late = S("S2b"); // Y-1 23:50
      const Y = booked("S2a").completed;
      const Y0 = booked("S2b").completed;
      expect(Y0).toBe(dayKey(addDays(parseDay(Y), -1)));
      const F = [range(Y0, dayKey(T))];
      const twoDays = () => rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [Y0, Y]);

      if (await stillCompleted(request, owner, "S2a")) {
        // As rebuilt at boot.
        const rebuilt = await twoDays();
        expectFigures(rebuilt[Y], salesFigures([{ sale: early }]), `${Y}: the 00:30 sale (rebuilt)`);
        expectFigures(rebuilt[Y0], salesFigures([{ sale: late }]), `${Y0}: only the 23:50 sale (rebuilt)`);
        // Refunding it today makes the fold recompute the 00:30 sale's own day.
        await refund(request, owner, early.id, true);
      }
      await waitForDay(request, owner, wh, dayKey(T), [{ sale: early, sign: -1 }]);
      const folded = await twoDays();
      expectFigures(folded[Y], salesFigures([{ sale: early }]), `${Y}: the 00:30 sale (after the fold)`);
      expectFigures(folded[Y0], salesFigures([{ sale: late }]), `${Y0}: the 00:30 sale did not move to the day before`);
      const items = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_DAILY", F, [Y0, Y]);
      expect(items[Y].qtySold, "1 unit on Y").toBe(1);
      expect(items[Y0].qtySold, "2 units on the day before").toBe(2);
    });

    test("7. WEEKLY: a Sunday sale is in the week of the Monday before; the Monday after starts the next week", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H7;
      const sunday = booked("S7a").completed;
      expect(parseDay(sunday).getDay(), "S7a is dated on a Sunday").toBe(0);
      const monday = dayKey(addDays(parseDay(sunday), -6));
      const nextMonday = dayKey(addDays(parseDay(sunday), 1));
      expect(parseDay(monday).getDay()).toBe(1);
      const F = [range(monday, dayKey(T))];

      const weeks = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_WEEKLY", F, [monday, nextMonday]);
      expectFigures(
        weeks[monday],
        salesFigures([{ sale: S("S7b") }, { sale: S("S7c") }, { sale: S("S7a") }]),
        `week of ${monday}: Monday + Saturday + SUNDAY ${sunday}`,
      );
      expectFigures(weeks[nextMonday], salesFigures([{ sale: S("S7d") }]), `week of ${nextMonday}: the Monday after, 00:20`);
      const search = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_WEEKLY", filters: F, metric: SALES, field: "revenue" });
      expect(search.keys, "the weeks with sales, by revenue").toEqual([monday, nextMonday]);
      const itemWeeks = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_WEEKLY", F, [monday, nextMonday]);
      expectFigures(
        itemWeeks[monday],
        itemFigures([{ sale: S("S7b") }, { sale: S("S7c") }, { sale: S("S7a") }]),
        `items, week of ${monday}`,
      );
      // The days themselves: the Sunday sale is on Sunday.
      const d = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [
        booked("S7c").completed,
        sunday,
        nextMonday,
      ]);
      expectFigures(d[sunday], salesFigures([{ sale: S("S7a") }]), `DAILY ${sunday}`);
      // Walk-in vs the customer over the week.
      const c = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_CUSTOMER", F, ["", M.customer]);
      expectFigures(c[""], salesFigures([{ sale: S("S7a") }, { sale: S("S7c") }, { sale: S("S7d") }]), 'walk-in ""');
      expectFigures(c[M.customer], salesFigures([{ sale: S("S7b") }]), "the customer");
    });

    test("11. refunds of yesterday's sales through RefundSale (restock, then money-only) land on today within seconds", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.H11;
      const a = S("S11a");
      const b = S("S11b");
      const Y = booked("S11a").completed;
      const T0 = dayKey(T);
      const F = [range(Y, T0)];

      let restockMs = -1;
      let moneyMs = -1;
      if (await stillCompleted(request, owner, "S11a")) {
        await refund(request, owner, a.id, true);
        restockMs = await waitForDay(request, owner, wh, T0, [{ sale: a, sign: -1 }]);
      }
      if (await stillCompleted(request, owner, "S11b")) {
        await refund(request, owner, b.id, false);
        moneyMs = await waitForDay(request, owner, wh, T0, [
          { sale: a, sign: -1 },
          { sale: b, sign: -1 },
        ]);
      }
      const rows = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [Y, T0]);
      expectFigures(rows[Y], salesFigures([{ sale: a }, { sale: b }]), `${Y}: yesterday is unchanged`);
      expectFigures(rows[T0], salesFigures([{ sale: a, sign: -1 }, { sale: b, sign: -1 }]), `${T0}: both taken back today`);
      const items = await rowsOf(request, owner, wh, ITEMS, "GROUP_TYPE_DAILY", F, [Y, T0]);
      expectFigures(
        items[T0],
        itemFigures([{ sale: a, sign: -1 }, { sale: b, sign: -1 }]),
        "items today: the money-only refund takes its cost back too",
      );
      expectFigures(await summaryOf(request, owner, wh, SALES, F), zero(SALES_FIELDS), "the two days net to zero");
      test.info().annotations.push({ type: "refund fold", description: `restock ${restockMs} ms, money-only ${moneyMs} ms` });
      if (restockMs >= 0) expect(restockMs).toBeLessThan(10_000);
      if (moneyMs >= 0) expect(moneyMs).toBeLessThan(10_000);
    });
  });
});
