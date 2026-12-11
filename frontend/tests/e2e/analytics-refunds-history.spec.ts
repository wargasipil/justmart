import fs from "node:fs";

import type { APIRequestContext } from "@playwright/test";

import {
  addDays,
  call,
  createCashier,
  createCustomer,
  createStockedProduct,
  createWarehouse,
  dayKey,
  type Figures,
  localStamp,
  marker,
  me,
  metricSearch,
  ownerToken,
  parseDay,
  type ProductRec,
  range,
  refund,
  REFUND_FIELDS,
  REFUNDS,
  rowsOf,
  SALES,
  salesFigures,
  type SaleRec,
  saleStatus,
  sell,
  show,
  summaryOf,
  today,
  zero,
} from "./_saleReport";
import { addLot } from "./_stockReport";
import { expect, test } from "./_helpers";

// Analytics wave 2, the Refunds metric (metrics/sales/refunds): the scenarios that need PAST days and the UPGRADE.
//
// A live server stamps every refund "now", so the history is made on the PREVIOUS version (the switch-over build,
// whose sale tables are already built: analytic_report_builds holds `sale` v1 and no `sale_refund`), then dated:
//
//   1. seed     previous version on a fresh database; JUSTMART_REFUNDS_PHASE=seed sells and refunds through the real
//               RPCs and writes the manifest (JUSTMART_REFUNDS_MANIFEST) naming the local time each sale/refund is
//               to be dated at.
//   2. date     server stopped, every outbox row done: dump the report tables (python analytics-refunds-history.dump.py <db> <out.json>), then
//               python analytics-sale-report-history.backdate.py <manifest> <justmart.db>.
//   3. boot     THIS version twice on that database; dump the tables after each boot (JUSTMART_REFUNDS_DUMPS =
//               "<before>;<boot1>;<boot2>") and keep both boot logs (JUSTMART_REFUNDS_BOOT_LOGS = "<boot1>;<boot2>").
//   4. verify   JUSTMART_REFUNDS_PHASE=verify on the second boot.
//
// Without the phase variable the whole file is skipped.
//
// The history, T = the seed day, Y = T-1 (warehouse U is the upgrade, Z the fold's 00:30, F the fold's "sold earlier"):
//   U1  cashier C, customer K, PA x2 + fee 1.000   completed T-3 10:00, refunded Y 00:30 (restock)
//   U2  owner, walk-in, PB x1                       completed T-3 11:00, refunded T-2 23:50 (money only)
//   U3  owner, walk-in, PA x1                       completed Y 09:00, never refunded
//   U4  cashier C, walk-in, PB x2                   completed and refunded today (restock), not dated
//   Z1  cashier C, customer K, PA x1                completed T-2 10:00, refunded Y 00:30 (restock)
//   F1  owner, walk-in, PA x1                       completed T-3 15:00, refunded TODAY by the verify (after the upgrade)

const PHASE = process.env.JUSTMART_REFUNDS_PHASE ?? "";
const MANIFEST = process.env.JUSTMART_REFUNDS_MANIFEST ?? "";
const DUMPS = (process.env.JUSTMART_REFUNDS_DUMPS ?? "").split(";").filter(Boolean);
const BOOT_LOGS = (process.env.JUSTMART_REFUNDS_BOOT_LOGS ?? "").split(";").filter(Boolean);
const FOLD_TIMEOUT = 15_000;

type Backdate = { saleId: string; completedAt: string; refundedAt?: string };
type Manifest = {
  seededOn: string;
  marker: string;
  ownerId: string;
  cashierId: string;
  customer: string;
  warehouses: Record<"U" | "Z" | "F", string>;
  products: Record<string, ProductRec>;
  lots: Record<string, string>;
  sales: Record<string, SaleRec>;
  restocked: Record<string, boolean>;
  bookedOn: Record<string, { completed: string; refunded?: string }>;
  backdate: Backdate[];
};

type Dump = {
  builds: Array<Record<string, unknown>>;
  tables: Record<string, Array<Record<string, unknown>>>;
};

const readJson = <T>(p: string): T => JSON.parse(fs.readFileSync(p, "utf8")) as T;

function expectFigures(actual: Figures | undefined, expected: Figures, what: string) {
  expect(actual, `${what}: ${show(actual)} vs expected ${show(expected)}`).toEqual(expected);
}

/** Expected Refunds figures of a set of refunded sales. */
function refundFigures(sales: Array<{ sale: SaleRec; restocked: boolean }>): Figures {
  const out = zero(REFUND_FIELDS);
  for (const { sale, restocked } of sales) {
    out.refundCount += 1;
    out.refundAmount += sale.total;
    out.restockedCount += restocked ? 1 : 0;
  }
  return out;
}

test.describe("analytics refunds: history, upgrade backfill, refunds on a later day", () => {
  test.skip(!PHASE || !MANIFEST, "needs JUSTMART_REFUNDS_PHASE=seed|verify and JUSTMART_REFUNDS_MANIFEST");

  test.describe("seed (run on the PREVIOUS version)", () => {
    test.skip(PHASE !== "seed", "seed phase only");

    test("seed: sales and refunds to be dated into the past", async ({ request }) => {
      test.setTimeout(180_000);
      const owner = await ownerToken(request);
      const ownerId = await me(request, owner);
      const m = marker();
      const T = today();
      const Y = addDays(T, -1);
      const warehouses = {
        U: await createWarehouse(request, owner, `RFU${m}`, `RF upgrade ${m}`),
        Z: await createWarehouse(request, owner, `RFZ${m}`, `RF refold ${m}`),
        F: await createWarehouse(request, owner, `RFF${m}`, `RF fold ${m}`),
      };
      const PA = await createStockedProduct(request, owner, warehouses.U, `RFH-${m}-A`, `RF History ${m} A`, 3_000, 1_000);
      const PB = await createStockedProduct(request, owner, warehouses.U, `RFH-${m}-B`, `RF History ${m} B`, 5_000, 2_000);
      const lots: Record<string, string> = {
        ZA: await addLot(request, owner, warehouses.Z, PA.id, `RFH-${m}-A-Z`, 1_000, 50),
        FA: await addLot(request, owner, warehouses.F, PA.id, `RFH-${m}-A-F`, 1_000, 50),
      };
      const cashier = await createCashier(request, owner, `RFH${m}`, [warehouses.U, warehouses.Z, warehouses.F]);
      const customer = await createCustomer(request, owner, `RF History K ${m}`);

      const sales: Record<string, SaleRec> = {};
      const restocked: Record<string, boolean> = {};
      const bookedOn: Manifest["bookedOn"] = {};
      const backdate: Backdate[] = [];
      const date = (key: string, done: Date, dh: [number, number], back?: Date, bh?: [number, number]) => {
        bookedOn[key] = { completed: dayKey(done), ...(back ? { refunded: dayKey(back) } : {}) };
        backdate.push({
          saleId: sales[key].id,
          completedAt: localStamp(done, dh[0], dh[1]),
          ...(back && bh ? { refundedAt: localStamp(back, bh[0], bh[1]) } : {}),
        });
      };

      sales.U1 = await sell(request, cashier.token, warehouses.U, [{ product: PA, qty: 2 }], { customerId: customer, fee: 1_000 });
      await refund(request, owner, sales.U1.id, true);
      restocked.U1 = true;
      date("U1", addDays(T, -3), [10, 0], Y, [0, 30]);

      sales.U2 = await sell(request, owner, warehouses.U, [{ product: PB, qty: 1 }]);
      await refund(request, owner, sales.U2.id, false);
      restocked.U2 = false;
      date("U2", addDays(T, -3), [11, 0], addDays(T, -2), [23, 50]);

      sales.U3 = await sell(request, owner, warehouses.U, [{ product: PA, qty: 1 }]);
      date("U3", Y, [9, 0]);

      sales.U4 = await sell(request, cashier.token, warehouses.U, [{ product: PB, qty: 2 }]);
      await refund(request, owner, sales.U4.id, true);
      restocked.U4 = true;
      bookedOn.U4 = { completed: dayKey(T), refunded: dayKey(T) };

      sales.Z1 = await sell(request, cashier.token, warehouses.Z, [{ product: PA, qty: 1 }], { customerId: customer });
      await refund(request, owner, sales.Z1.id, true);
      restocked.Z1 = true;
      date("Z1", addDays(T, -2), [10, 0], Y, [0, 30]);

      sales.F1 = await sell(request, owner, warehouses.F, [{ product: PA, qty: 1 }]);
      date("F1", addDays(T, -3), [15, 0]);

      expect(sales.U1.cashierId).toBe(cashier.id);
      expect(sales.U1.total, "U1 total: 2 x 3.000 + fee 1.000").toBe(7_000);
      const manifest: Manifest = {
        seededOn: dayKey(T),
        marker: m,
        ownerId,
        cashierId: cashier.id,
        customer,
        warehouses,
        products: { PA, PB },
        lots,
        sales,
        restocked,
        bookedOn,
        backdate,
      };
      fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
    });
  });

  test.describe("verify (run on THIS version, second boot on the seeded database)", () => {
    test.skip(PHASE !== "verify", "verify phase only");
    test.describe.configure({ mode: "serial" });

    let M: Manifest;
    let T: Date;
    test.beforeAll(() => {
      M = readJson<Manifest>(MANIFEST);
      T = today();
    });
    test.beforeEach(() => {
      test.skip(M.seededOn !== dayKey(T), `the seed was made on ${M.seededOn}; every date is relative to that day`);
    });
    const S = (k: string) => M.sales[k];
    const R = (k: string) => ({ sale: S(k), restocked: M.restocked[k] });
    const d = (n: number) => dayKey(addDays(T, n));

    test("8a. upgrade: the first boot built sale_refund_daily_reports from history (build `sale_refund` v1), left the sale tables and the `sale` build alone; the second boot rebuilt nothing", async () => {
      test.skip(DUMPS.length !== 3 || BOOT_LOGS.length !== 2, "needs JUSTMART_REFUNDS_DUMPS (3) and JUSTMART_REFUNDS_BOOT_LOGS (2)");
      const [before, boot1, boot2] = DUMPS.map((p) => readJson<Dump>(p));
      const build = (dump: Dump, name: string) => dump.builds.find((b) => b.name === name);

      // Before the upgrade: the previous version had built `sale` (v1) and had no Refunds table at all.
      expect(build(before, "sale"), "the previous version built the sale report").toMatchObject({ name: "sale", version: 1 });
      expect(build(before, "sale_refund"), "no sale_refund build before the upgrade").toBeUndefined();
      expect(before.tables.sale_refund_daily_reports, "no Refunds table before 00069").toBeUndefined();

      // Boot 1: sale_refund built once; the `sale` build row and both sale tables are byte-for-byte what they were.
      expect(build(boot1, "sale_refund")).toMatchObject({ name: "sale_refund", version: 1 });
      expect(build(boot1, "sale"), "the sale build row is untouched (not rebuilt)").toEqual(build(before, "sale"));
      expect(build(boot1, "stock"), "the stock build row is untouched").toEqual(build(before, "stock"));
      expect(boot1.tables.sale_daily_reports, "sale_daily_reports left alone").toEqual(before.tables.sale_daily_reports);
      expect(boot1.tables.sale_item_daily_reports, "sale_item_daily_reports left alone").toEqual(
        before.tables.sale_item_daily_reports,
      );

      // The Refunds rows, exactly: one per refunded sale's (refund day, warehouse, cashier, customer) cell.
      const cell = (k: string) => ({
        day: M.bookedOn[k].refunded!,
        warehouse_id: S(k).warehouseId,
        user_id: S(k).cashierId,
        customer_id: S(k).customerId,
        refund_count: 1,
        refund_amount: S(k).total,
        restocked_count: M.restocked[k] ? 1 : 0,
      });
      const ours = new Set(Object.values(M.warehouses));
      const rows = (boot1.tables.sale_refund_daily_reports ?? []).filter((r) => ours.has(String(r.warehouse_id)));
      const sortRows = (a: Array<Record<string, unknown>>) =>
        [...a].map((r) => ({ ...r, day: String(r.day).slice(0, 10) })).sort((x, y) => JSON.stringify(x).localeCompare(JSON.stringify(y)));
      expect(sortRows(rows), "sale_refund_daily_reports after the upgrade boot").toEqual(
        sortRows(["U1", "U2", "U4", "Z1"].map(cell)),
      );

      // Boot 2: nothing rebuilt, nothing changed.
      expect(boot2.builds, "the second boot rebuilt nothing").toEqual(boot1.builds);
      expect(boot2.tables, "the second boot changed no report table").toEqual(boot1.tables);
      const log1 = fs.readFileSync(BOOT_LOGS[0], "utf8");
      const log2 = fs.readFileSync(BOOT_LOGS[1], "utf8");
      expect(log1, "boot 1 logs the rebuild").toContain("rebuilt the sale report tables");
      expect(log1, "boot 1 rebuilt no stock table").not.toContain("rebuilt the stock report tables");
      expect(log2, "boot 2 logs no rebuild").not.toContain("rebuilt the sale report tables");
    });

    test("8b. upgrade: refunds made before the upgrade appear on their refund days (DAILY, USER, CUSTOMER, SUMMARY, search)", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.U;
      const F = [range(d(-3), d(0))];
      const days = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_DAILY", F, [d(-3), d(-2), d(-1), d(0)]);
      expectFigures(days[d(-3)], zero(REFUND_FIELDS), `${d(-3)}: U1/U2 were SOLD then, never refunded then`);
      expectFigures(days[d(-2)], refundFigures([R("U2")]), `${d(-2)}: U2's money-only refund (23:50)`);
      expectFigures(days[d(-1)], refundFigures([R("U1")]), `${d(-1)}: U1's refund at 00:30`);
      expectFigures(days[d(0)], refundFigures([R("U4")]), `${d(0)}: U4 refunded today by the previous version`);
      expectFigures(await summaryOf(request, owner, wh, REFUNDS, F), refundFigures([R("U1"), R("U2"), R("U4")]), "U headline");
      // U3 (sold yesterday, not refunded) adds nothing; the 00:30 refund is not on the day before.
      const users = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_USER", F, [M.cashierId, M.ownerId]);
      expectFigures(users[M.cashierId], refundFigures([R("U1"), R("U4")]), "the cashier's row (U1, U4 refunded by the owner)");
      expectFigures(users[M.ownerId], refundFigures([R("U2")]), "the owner's row");
      const customers = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_CUSTOMER", F, ["", M.customer]);
      expectFigures(customers[M.customer], refundFigures([R("U1")]), "customer K");
      expectFigures(customers[""], refundFigures([R("U2"), R("U4")]), "walk-in");
      const search = await metricSearch(request, owner, wh, {
        group: "GROUP_TYPE_DAILY",
        filters: F,
        metric: REFUNDS,
        field: "refund_amount",
      });
      // Amounts: U1 7.000 (Y), U4 10.000 (T), U2 5.000 (T-2); only days with a refund.
      expect(search.keys, "days with refunds, by amount").toEqual([d(0), d(-1), d(-2)]);
      expect(search.hasNext).toBe(false);
      // The Sales tables were not rebuilt at the upgrade: they still read as the previous version folded them
      // (every sale on the seed day), which is the "left alone" the card asks for, seen through the API.
      const salesDays = await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [d(-3), d(-1), d(0)]);
      expect(salesDays[d(-3)].salesCount, "Sales of T-3 not rebuilt from the dated history").toBe(0);
      expect(salesDays[d(0)].salesCount, "Sales of today as folded before the upgrade").toBe(1);
    });

    test("3. a sale completed 3 days ago and refunded today: Refunds has it on today's row only; its own day is asked and all zero; Sales takes it back today", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.F;
      const f1 = S("F1");
      const D = M.bookedOn.F1.completed;
      expect(D).toBe(d(-3));
      const F = [range(D, d(0))];
      if ((await saleStatus(request, owner, f1.id)) === "SALE_STATUS_COMPLETED") {
        expect(await summaryOf(request, owner, wh, REFUNDS, F), "no refund before").toEqual(zero(REFUND_FIELDS));
        await refund(request, owner, f1.id, true);
      }
      await expect
        .poll(async () => summaryOf(request, owner, wh, REFUNDS, F), { timeout: FOLD_TIMEOUT, message: "the refund folds" })
        .toEqual(refundFigures([{ sale: f1, restocked: true }]));
      // Sales: the fold recomputes BOTH of the sale's days (its completion day and today).
      await expect
        .poll(async () => rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [D, d(0)]), { timeout: FOLD_TIMEOUT })
        .toEqual({ [D]: salesFigures([{ sale: f1 }]), [d(0)]: salesFigures([{ sale: f1, sign: -1 }]) });

      const days = await rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_DAILY", F, [D, d(-2), d(-1), d(0)]);
      expectFigures(days[D], zero(REFUND_FIELDS), `${D}: the sale's own day, asked, all zero`);
      expectFigures(days[d(-2)], zero(REFUND_FIELDS), `${d(-2)}`);
      expectFigures(days[d(-1)], zero(REFUND_FIELDS), `${d(-1)}`);
      expectFigures(days[d(0)], refundFigures([{ sale: f1, restocked: true }]), `${d(0)}: the refund's day`);
      const search = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_DAILY", filters: F, metric: REFUNDS, field: "refund_count" });
      expect(search.keys, "only the refund's day is a row").toEqual([d(0)]);
      // Weekly / monthly put it in today's bucket too (the refund's day decides).
      const wk = await metricSearch(request, owner, wh, { group: "GROUP_TYPE_WEEKLY", filters: F, metric: REFUNDS, field: "refund_count" });
      const monday = addDays(T, -((T.getDay() + 6) % 7));
      expect(wk.keys).toEqual([dayKey(monday)]);
    });

    test("3b. a refund at local 00:30 lands on that local day: rebuilt there at the upgrade, and the fold (a cost correction refolds the sale) keeps it there", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const wh = M.warehouses.Z;
      const z1 = S("Z1");
      const Yd = M.bookedOn.Z1.refunded!;
      expect(Yd).toBe(d(-1));
      const F = [range(d(-3), d(0))];
      const want = {
        [d(-3)]: zero(REFUND_FIELDS),
        [d(-2)]: zero(REFUND_FIELDS),
        [d(-1)]: refundFigures([{ sale: z1, restocked: true }]),
        [d(0)]: zero(REFUND_FIELDS),
      };
      const four = () => rowsOf(request, owner, wh, REFUNDS, "GROUP_TYPE_DAILY", F, [d(-3), d(-2), d(-1), d(0)]);
      expect(await four(), "as rebuilt at the upgrade boot").toEqual(want);

      // A cost correction of Z1's lot makes the sale_report refold Z1 (batch_cost_changed): every cell it touches is
      // recomputed by the fold's own day logic (metric.LocalDay), including the Refunds cell of its refund day.
      const cost = 1_000 + (Date.now() % 500) + 1;
      await call(request, owner, "inventory_iface.v1.BatchService/UpdateBatch", {
        id: M.lots.ZA,
        batchNumber: `RFH-${M.marker}-A-Z`,
        expiryDate: "2099-12-31",
        costPrice: String(cost),
      });
      // Wait for the refold through Sales: Z1's completion day (T-2) carries the new cost.
      await expect
        .poll(async () => (await rowsOf(request, owner, wh, SALES, "GROUP_TYPE_DAILY", F, [d(-2)]))[d(-2)].cogs, {
          timeout: FOLD_TIMEOUT,
          message: "the cost correction refolds Z1",
        })
        .toBe(cost);
      expect(await four(), "after the fold: still on the local day of 00:30, nothing on the UTC day before").toEqual(want);
    });
  });
});
