import fs from "node:fs";

import type { APIRequestContext } from "@playwright/test";

import {
  addDays,
  call,
  createCashier,
  createCustomer,
  createWarehouse,
  customerF,
  dayKey,
  type Figures,
  ITEMS,
  localStamp,
  marker,
  me,
  ownerToken,
  type ProductRec,
  productF,
  range,
  refund,
  REFUNDS,
  rowsOf,
  SALES,
  sell,
  summaryOf,
  today,
} from "./_saleReport";
import { expect, test } from "./_helpers";

// Card t_fb4b1c1e, scenario 2: a cost correction of a lot sold across SEVERAL cells. The sale report recomputes, once
// per distinct cell, the Sales cells (day x warehouse x cashier x customer) and the lot's Product sales cells (day x
// warehouse x cashier) of every sale that drew from the lot, on its completion day and, once refunded, its refund day.
// The Refunds cells hold no cost and must not move.
//
// The history needs PAST days, and a live server books every sale "now", so the run has steps (like
// analytics-sale-report-history.spec.ts):
//   1. seed     JUSTMART_COST_REFOLD_PHASE=seed on THIS build: sells through the real RPCs and writes the manifest
//               (JUSTMART_COST_REFOLD_MANIFEST) naming each sale's local time.
//   2. date     server stopped: analytics-sale-report-history.backdate{,-pg}.py <manifest> moves completed_at, then
//               DELETE FROM analytic_report_builds WHERE name IN ('sale', 'sale_refund') so the next boot rebuilds the
//               report tables from the dated history.
//   3. verify   JUSTMART_COST_REFOLD_PHASE=verify: checks every cell at the lot's ORIGINAL cost, corrects the lot's
//               cost through UpdateBatch (-> batch_cost_changed) and checks every cell again. Re-runnable: when the lot
//               already carries the corrected cost (a later boot, e.g. after a forced rebuild), only the after-state
//               is checked, which is how "a boot-time rebuild changes nothing" is asserted from the user's side.
//
// The shop (warehouse W unless said; O = owner, K = a cashier, C = a customer; D2/D1/D0 = two days ago / yesterday /
// today). Product P sells at 3.000 from lot L (cost 1.000, expires first) then lot L2 (cost 1.200); product Q at 5.000
// from lot LQ (cost 2.000). Two of L's ten units are transferred to warehouse W2.
//   S1 D2 O walk-in   P x2 + Q x1      (L 2)
//   S2 D2 O C         P x1             (L 1)   at 00:30 local (the UTC date is the day before on a UTC+7 shop)
//   S3 D2 K walk-in   P x3             (L 3)
//   S4 D1 O walk-in   P x1             (L 1)   refunded (restocked) TODAY
//   S5 D1 K C         P x3             (L 1 + L2 2: the line spans both lots)   at 06:45 local
//   S6 D1 K walk-in   Q x1             (no L: its cells must not move)
//   S7 D0 O walk-in   P x2             (L2 2: today's cell also holds S4's refund, -L 1)
//   S8 D1 O walk-in   P x1 in W2       (L, transferred: another warehouse's cells)

const PHASE = process.env.JUSTMART_COST_REFOLD_PHASE ?? "";
const MANIFEST = process.env.JUSTMART_COST_REFOLD_MANIFEST ?? "";
const COST_L0 = 1_000; // L's cost as received
const COST_L1 = 1_700; // the correction
const COST_L2 = 1_200;
const COST_Q = 2_000;
const PRICE_P = 3_000;
const PRICE_Q = 5_000;

type Manifest = {
  seededOn: string;
  marker: string;
  ownerId: string;
  cashierId: string;
  customerId: string;
  wh: string;
  wh2: string;
  products: Record<string, ProductRec>;
  lots: { L: string; L2: string; LQ: string };
  sales: Record<string, string>;
  backdate: Array<{ saleId: string; completedAt: string }>;
};

const sf = (revenue: number, cogs: number, salesCount: number): Figures => ({
  revenue,
  cogs,
  profit: revenue - cogs,
  salesCount,
  serviceFee: 0,
  discount: 0,
});
const itf = (itemRevenue: number, cogs: number, qtySold: number): Figures => ({
  itemRevenue,
  cogs,
  grossProfit: itemRevenue - cogs,
  qtySold,
});
const rf = (refundCount: number, refundAmount: number, restockedCount: number): Figures => ({
  refundCount,
  refundAmount,
  restockedCount,
});

/** Every figure the scenario reads, as the user's analytics serves it, for L at cost cL. */
function expectedState(M: Manifest, cL: number, d: { D2: string; D1: string; D0: string }) {
  const O = M.ownerId;
  const K = M.cashierId;
  const P = PRICE_P;
  return {
    [`W sales by cashier ${d.D2}`]: { [O]: sf(2 * P + PRICE_Q + P, 3 * cL + COST_Q, 2), [K]: sf(3 * P, 3 * cL, 1) },
    [`W sales by cashier ${d.D1}`]: { [O]: sf(P, cL, 1), [K]: sf(3 * P + PRICE_Q, cL + 2 * COST_L2 + COST_Q, 2) },
    [`W sales by cashier ${d.D0}`]: { [O]: sf(2 * P - P, 2 * COST_L2 - cL, 1 - 1), [K]: sf(0, 0, 0) },
    [`W sales of customer C by cashier ${d.D2}`]: { [O]: sf(P, cL, 1), [K]: sf(0, 0, 0) },
    [`W sales of customer C by cashier ${d.D1}`]: { [O]: sf(0, 0, 0), [K]: sf(3 * P, cL + 2 * COST_L2, 1) },
    [`W sales of customer C by cashier ${d.D0}`]: { [O]: sf(0, 0, 0), [K]: sf(0, 0, 0) },
    [`W product sales of P by cashier ${d.D2}`]: { [O]: itf(3 * P, 3 * cL, 3), [K]: itf(3 * P, 3 * cL, 3) },
    [`W product sales of P by cashier ${d.D1}`]: { [O]: itf(P, cL, 1), [K]: itf(3 * P, cL + 2 * COST_L2, 3) },
    [`W product sales of P by cashier ${d.D0}`]: { [O]: itf(2 * P - P, 2 * COST_L2 - cL, 2 - 1), [K]: itf(0, 0, 0) },
    [`W product sales of Q by cashier ${d.D2}`]: { [O]: itf(PRICE_Q, COST_Q, 1), [K]: itf(0, 0, 0) },
    [`W product sales of Q by cashier ${d.D1}`]: { [O]: itf(0, 0, 0), [K]: itf(PRICE_Q, COST_Q, 1) },
    [`W product sales of Q by cashier ${d.D0}`]: { [O]: itf(0, 0, 0), [K]: itf(0, 0, 0) },
    "W refunds by day": { [d.D2]: rf(0, 0, 0), [d.D1]: rf(0, 0, 0), [d.D0]: rf(1, P, 1) },
    "W2 sales by day": { [d.D2]: sf(0, 0, 0), [d.D1]: sf(P, cL, 1), [d.D0]: sf(0, 0, 0) },
    "W2 product sales by day": { [d.D2]: itf(0, 0, 0), [d.D1]: itf(P, cL, 1), [d.D0]: itf(0, 0, 0) },
    "W2 refunds by day": { [d.D2]: rf(0, 0, 0), [d.D1]: rf(0, 0, 0), [d.D0]: rf(0, 0, 0) },
  };
}

async function readState(request: APIRequestContext, owner: string, M: Manifest, d: { D2: string; D1: string; D0: string }) {
  const O = M.ownerId;
  const K = M.cashierId;
  const out: Record<string, Record<string, Figures>> = {};
  for (const day of [d.D2, d.D1, d.D0]) {
    const F = [range(day, day)];
    out[`W sales by cashier ${day}`] = await rowsOf(request, owner, M.wh, SALES, "GROUP_TYPE_USER", F, [O, K]);
    out[`W sales of customer C by cashier ${day}`] = await rowsOf(request, owner, M.wh, SALES, "GROUP_TYPE_USER", [
      ...F,
      customerF(M.customerId),
    ], [O, K]);
    out[`W product sales of P by cashier ${day}`] = await rowsOf(request, owner, M.wh, ITEMS, "GROUP_TYPE_USER", [
      ...F,
      productF(M.products.P.id),
    ], [O, K]);
    out[`W product sales of Q by cashier ${day}`] = await rowsOf(request, owner, M.wh, ITEMS, "GROUP_TYPE_USER", [
      ...F,
      productF(M.products.Q.id),
    ], [O, K]);
  }
  const all = [range(d.D2, d.D0)];
  const days = [d.D2, d.D1, d.D0];
  out["W refunds by day"] = await rowsOf(request, owner, M.wh, REFUNDS, "GROUP_TYPE_DAILY", all, days);
  out["W2 sales by day"] = await rowsOf(request, owner, M.wh2, SALES, "GROUP_TYPE_DAILY", all, days);
  out["W2 product sales by day"] = await rowsOf(request, owner, M.wh2, ITEMS, "GROUP_TYPE_DAILY", all, days);
  out["W2 refunds by day"] = await rowsOf(request, owner, M.wh2, REFUNDS, "GROUP_TYPE_DAILY", all, days);
  return out;
}

async function getLot(request: APIRequestContext, owner: string, id: string) {
  const r = await call<{ batch: { batchNumber: string; expiryDate: string; costPrice: string } }>(
    request,
    owner,
    "inventory_iface.v1.BatchService/GetBatch",
    { id },
  );
  return r.batch;
}

test.describe("analytics sale report: a lot-cost correction recomputes every cell the lot was sold in", () => {
  test.skip(!PHASE || !MANIFEST, "needs JUSTMART_COST_REFOLD_PHASE=seed|verify and JUSTMART_COST_REFOLD_MANIFEST");
  test.describe.configure({ timeout: 180_000 });

  test.describe("seed", () => {
    test.skip(PHASE !== "seed", "seed phase only");

    test("seed: one lot sold across two warehouses, three days, two cashiers, a customer and a later refund", async ({
      request,
    }) => {
      const owner = await ownerToken(request);
      const m = marker();
      const T = today();
      const D2 = addDays(T, -2);
      const D1 = addDays(T, -1);
      const wh = await createWarehouse(request, owner, `CRC${m}`, `Cost refold cells ${m}`);
      const wh2 = await createWarehouse(request, owner, `CRD${m}`, `Cost refold cells ${m} W2`);
      const product = async (tag: string, price: number) =>
        (
          await call<{ product: { id: string } }>(request, owner, "inventory_iface.v1.ProductService/CreateProduct", {
            sku: `CRC-${m}-${tag}`,
            name: `Cost refold cells ${m} ${tag}`,
            unit: "pcs",
            unitPrice: String(price),
          })
        ).product.id;
      const lot = async (productId: string, tag: string, cost: number, qty: number, expiryDate: string) =>
        (
          await call<{ batch: { id: string } }>(
            request,
            owner,
            "inventory_iface.v1.BatchService/CreateBatch",
            { productId, batchNumber: `CRC-${m}-${tag}`, expiryDate, costPrice: String(cost), initialQuantity: String(qty) },
            wh,
          )
        ).batch.id;
      const pId = await product("P", PRICE_P);
      const qId = await product("Q", PRICE_Q);
      const P: ProductRec = { id: pId, sku: `CRC-${m}-P`, name: `Cost refold cells ${m} P`, price: PRICE_P, cost: COST_L0 };
      const Q: ProductRec = { id: qId, sku: `CRC-${m}-Q`, name: `Cost refold cells ${m} Q`, price: PRICE_Q, cost: COST_Q };
      const L = await lot(pId, "L", COST_L0, 10, "2098-06-30");
      const L2 = await lot(pId, "L2", COST_L2, 100, "2099-06-30");
      const LQ = await lot(qId, "LQ", COST_Q, 100, "2099-06-30");
      await call(request, owner, "warehouse_iface.v1.StockTransferService/CreateTransfer", {
        fromWarehouseId: wh,
        toWarehouseId: wh2,
        note: `cost refold cells ${m}`,
        lines: [{ batchId: L, qty: 2 }],
      });
      const customerId = await createCustomer(request, owner, `Cost refold cells ${m} C`);
      const K = await createCashier(request, owner, `CRC${m}`, [wh]);

      const sales: Record<string, string> = {};
      const backdate: Manifest["backdate"] = [];
      const at = (key: string, id: string, day: Date | null, h = 0, mi = 0) => {
        sales[key] = id;
        if (day) backdate.push({ saleId: id, completedAt: localStamp(day, h, mi) });
      };
      at("S1", (await sell(request, owner, wh, [{ product: P, qty: 2 }, { product: Q, qty: 1 }])).id, D2, 9, 0);
      at("S2", (await sell(request, owner, wh, [{ product: P, qty: 1 }], { customerId })).id, D2, 0, 30);
      at("S3", (await sell(request, K.token, wh, [{ product: P, qty: 3 }])).id, D2, 11, 0);
      at("S4", (await sell(request, owner, wh, [{ product: P, qty: 1 }])).id, D1, 9, 0);
      at("S5", (await sell(request, K.token, wh, [{ product: P, qty: 3 }], { customerId })).id, D1, 6, 45);
      at("S6", (await sell(request, K.token, wh, [{ product: Q, qty: 1 }])).id, D1, 12, 0);
      at("S7", (await sell(request, owner, wh, [{ product: P, qty: 2 }])).id, null);
      at("S8", (await sell(request, owner, wh2, [{ product: P, qty: 1 }])).id, D1, 15, 0);
      await refund(request, owner, sales.S4, true);

      const manifest: Manifest = {
        seededOn: dayKey(T),
        marker: m,
        ownerId: await me(request, owner),
        cashierId: K.id,
        customerId,
        wh,
        wh2,
        products: { P, Q },
        lots: { L, L2, LQ },
        sales,
        backdate,
      };
      fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2));
    });
  });

  test.describe("verify", () => {
    test.skip(PHASE !== "verify", "verify phase only");

    test("2. a cost correction of lot L moves the COGS of every Sales and Product sales cell L was sold in (both warehouses, completion and refund days), and nothing else", async ({
      request,
    }) => {
      const M = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Manifest;
      const T = today();
      test.skip(M.seededOn !== dayKey(T), `the seed was made on ${M.seededOn}; every date is relative to that day`);
      const d = { D2: dayKey(addDays(T, -2)), D1: dayKey(addDays(T, -1)), D0: dayKey(T) };
      const owner = await ownerToken(request);
      const lot = await getLot(request, owner, M.lots.L);
      const cost = Number(lot.costPrice);
      const info = test.info();

      if (cost === COST_L0) {
        // Before: the dated history, rebuilt at boot, at L's original cost.
        const before = await readState(request, owner, M, d);
        expect(before, "before the correction: the dated history at L's original cost").toEqual(
          expectedState(M, COST_L0, d),
        );
        info.annotations.push({ type: "before", description: JSON.stringify(before) });

        const t0 = Date.now();
        await call(request, owner, "inventory_iface.v1.BatchService/UpdateBatch", {
          id: M.lots.L,
          batchNumber: lot.batchNumber,
          expiryDate: lot.expiryDate,
          costPrice: String(COST_L1),
        });
        // The refold is one event; wait for the whole after-state, then time it.
        await expect
          .poll(async () => readState(request, owner, M, d), {
            timeout: 30_000,
            message: "every cell L was sold in carries L's corrected cost",
          })
          .toEqual(expectedState(M, COST_L1, d));
        info.annotations.push({ type: "refold landed after (ms, incl. the polls' reads)", description: String(Date.now() - t0) });
      } else {
        expect(cost, "L carries either its original or its corrected cost").toBe(COST_L1);
        info.annotations.push({ type: "re-run", description: "L already corrected: checking the after-state only" });
      }

      const after = await readState(request, owner, M, d);
      info.annotations.push({ type: "after", description: JSON.stringify(after) });
      expect(after, "after the correction").toEqual(expectedState(M, COST_L1, d));
      // The two days' headlines agree with the cells (D2..D0 in W).
      const head = await summaryOf(request, owner, M.wh, SALES, [range(d.D2, d.D0)]);
      const e = expectedState(M, COST_L1, d);
      const sum = (k: string) =>
        Object.values(e[k] as Record<string, Figures>).reduce((a, f) => a + f.cogs, 0);
      expect(head.cogs, `W's COGS headline over ${d.D2}..${d.D0}`).toBe(
        sum(`W sales by cashier ${d.D2}`) + sum(`W sales by cashier ${d.D1}`) + sum(`W sales by cashier ${d.D0}`),
      );
    });
  });
});
