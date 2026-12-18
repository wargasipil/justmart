import { flattenRows, statementValues, type StatementModel } from "@wargasipil/san-ui-kit";
import { describe, expect, it } from "vitest";

import { NOTE } from "./notes";
import { profitLossModel } from "./profitLoss";
import { cols, labelOf, labels, lineIds, rowIds, sampleIncome } from "./testing";

const value = (m: StatementModel, id: string) => statementValues(m).get(id);

describe("profitLossModel", () => {
  it("follows the SAK EMKM order @RPT-21", () => {
    const m = profitLossModel(labels, cols([sampleIncome()]));
    expect(rowIds(m)).toEqual([
      "revenue",
      "goodsSales",
      "salesReturns",
      "netRevenue",
      "cogs",
      "grossProfit",
      "opex",
      "exp:c-rent",
      "exp:c-pay",
      "transferFees",
      "inventoryLoss",
      "depreciation",
      "totalOpex",
      "operatingProfit",
      "other",
      "inc:c-int",
      "inventoryGain",
      "cashDifference",
      "assetDisposal",
      "totalOther",
      "profitBeforeTax",
      "incomeTax",
      "netProfit",
    ]);
    expect(labelOf(m, "exp:c-rent")).toBe("Sewa");
    expect(labelOf(m, "revenue")).toBe(`pl.revenue (${NOTE.revenue})`);
    expect(labelOf(m, "cogs")).toBe(`pl.cogs (${NOTE.cogs})`);
    expect(labelOf(m, "opex")).toBe(`pl.opex (${NOTE.opex})`);
    expect(labelOf(m, "incomeTax")).toBe(`pl.incomeTax (${NOTE.incomeTax})`);
  });

  it("ends on LABA BERSIH equal to the server's net profit @RPT-21", () => {
    const now = sampleIncome();
    const before = sampleIncome({ goodsSales: 8_000_000n, salesReturns: 0n, expenses: [], otherIncome: [], netProfit: 1_690_000n });
    const m = profitLossModel(labels, cols([now, before]));
    const rows = flattenRows(m);
    expect(rows[rows.length - 1].row.id).toBe("netProfit");
    expect(value(m, "netProfit")).toEqual([Number(now.netProfit), Number(before.netProfit)]);
    expect(value(m, "netRevenue")).toEqual([9_800_000, 8_000_000]);
    expect(value(m, "grossProfit")).toEqual([3_800_000, 2_000_000]);
    expect(value(m, "totalOpex")).toEqual([-2_750_000, -250_000]);
    expect(value(m, "profitBeforeTax")).toEqual([1_049_000, 1_739_000]);
  });

  it("negates costs and keeps the signed other lines @RPT-21", () => {
    const m = profitLossModel(labels, cols([sampleIncome()]));
    expect(value(m, "salesReturns")).toEqual([-200_000]);
    expect(value(m, "cogs")).toEqual([-6_000_000]);
    expect(value(m, "depreciation")).toEqual([-200_000]);
    expect(value(m, "incomeTax")).toEqual([-49_000]);
    expect(value(m, "cashDifference")).toEqual([-2_000]);
    expect(value(m, "assetDisposal")).toEqual([-14_000]);
    expect(value(m, "inc:c-int")).toEqual([10_000]);
  });

  it("lists the union of categories, null where a column has none", () => {
    const before = sampleIncome({ expenses: [{ categoryId: "c-util", name: "Listrik", amount: 300_000n }] });
    const m = profitLossModel(labels, cols([sampleIncome(), before]));
    expect(lineIds(m).filter((id) => id.startsWith("exp:"))).toEqual(["exp:c-rent", "exp:c-pay", "exp:c-util"]);
    expect(value(m, "exp:c-util")).toEqual([null, -300_000]);
  });

  it("shows service revenue only when a column has it, and the change column only when comparing", () => {
    expect(lineIds(profitLossModel(labels, cols([sampleIncome()])))).not.toContain("serviceFees");
    expect(lineIds(profitLossModel(labels, cols([sampleIncome({ serviceFees: 5_000n })])))).toContain("serviceFees");
    // Pendapatan servis (a restaurant's service charge, card R3) likewise.
    expect(lineIds(profitLossModel(labels, cols([sampleIncome()])))).not.toContain("serviceCharges");
    expect(lineIds(profitLossModel(labels, cols([sampleIncome({ serviceCharges: 4_000n })])))).toContain("serviceCharges");
    expect(profitLossModel(labels, cols([sampleIncome()])).change).toBe(false);
    expect(profitLossModel(labels, cols([sampleIncome(), sampleIncome()])).change).toBe(true);
  });
});
