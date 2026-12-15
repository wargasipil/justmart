import { checkBalance, flattenRows, statementValues, type StatementModel } from "@wargasipil/san-ui-kit";
import { describe, expect, it } from "vitest";

import { balanceSheetModel, hasCashOutside } from "./balanceSheet";
import { NOTE } from "./notes";
import { balancedBalance, cols, labelOf, labels, lineIds, rowIds } from "./testing";

const value = (m: StatementModel, id: string) => statementValues(m).get(id);

describe("balanceSheetModel", () => {
  it("follows the SAK EMKM order: assets (current, fixed), liabilities, equity, then the check @RPT-20", () => {
    const m = balanceSheetModel(labels, cols([balancedBalance()]));
    expect(rowIds(m)).toEqual([
      "assets",
      "current",
      "cash",
      "cash:a1",
      "cash:a2",
      "cashOutside",
      "receivables",
      "inventory",
      "supplierAdvances",
      "totalCurrent",
      "fixed",
      "fixedCost",
      "accumulated",
      "totalFixed",
      "totalAssets",
      "liabilities",
      "payables",
      "taxPayable",
      "totalLiabilities",
      "equity",
      "capital",
      "drawings",
      "retained",
      "currentProfit",
      "totalEquity",
      "totalLe",
    ]);
    expect(m.check).toEqual({ a: "totalAssets", b: "totalLe" });
  });

  it("puts the CaLK note number on the lines a note explains @RPT-20", () => {
    const m = balanceSheetModel(labels, cols([balancedBalance()]));
    expect(labelOf(m, "cash")).toBe(`bs.cash (${NOTE.cash})`);
    expect(labelOf(m, "receivables")).toBe(`bs.receivables (${NOTE.receivables})`);
    expect(labelOf(m, "inventory")).toBe(`bs.inventory (${NOTE.inventory})`);
    expect(labelOf(m, "supplierAdvances")).toBe(`bs.supplierAdvances (${NOTE.advances})`);
    expect(labelOf(m, "fixed")).toBe(`bs.fixed (${NOTE.fixedAssets})`);
    expect(labelOf(m, "payables")).toBe(`bs.payables (${NOTE.payables})`);
    expect(labelOf(m, "taxPayable")).toBe(`bs.taxPayable (${NOTE.taxPayable})`);
    expect(labelOf(m, "capital")).toBe(`bs.capital (${NOTE.capital})`);
    expect(labelOf(m, "totalAssets")).toBe("bs.totalAssets");
  });

  it("balances a balanced answer and matches the server's totals @RPT-20", () => {
    const now = balancedBalance();
    const before = balancedBalance({ cash: [{ accountId: "a1", name: "Laci kasir", balance: 500_000n }], totalAssets: 17_200_000n, retainedEarnings: -2_550_000n, totalLiabilitiesEquity: 17_200_000n });
    const m = balanceSheetModel(labels, cols([now, before]));
    const a = value(m, "totalAssets")!;
    const b = value(m, "totalLe")!;
    expect(a).toEqual([21_700_000, 17_200_000]);
    expect(b).toEqual([21_700_000, 17_200_000]);
    expect(checkBalance(a, b).balanced).toBe(true);
    expect(value(m, "totalCurrent")).toEqual([11_700_000, 7_200_000]);
    expect(value(m, "totalFixed")).toEqual([10_000_000, 10_000_000]);
    expect(value(m, "accumulated")).toEqual([-2_000_000, -2_000_000]);
    expect(value(m, "drawings")).toEqual([-500_000, -500_000]);
    expect(value(m, "cash:a2")).toEqual([4_000_000, null]);
  });

  it("flags an answer that does not balance @RPT-20", () => {
    const m = balanceSheetModel(labels, cols([balancedBalance({ payables: 1_100_000n })]));
    expect(checkBalance(value(m, "totalAssets")!, value(m, "totalLe")!).balanced).toBe(false);
  });

  it("shows cash outside the accounts and advances only when non-zero @RPT-20", () => {
    const plain = balancedBalance({ cashOutside: 0n, supplierAdvances: 0n });
    expect(lineIds(balanceSheetModel(labels, cols([plain])))).not.toContain("cashOutside");
    expect(lineIds(balanceSheetModel(labels, cols([plain])))).not.toContain("supplierAdvances");
    expect(hasCashOutside(cols([plain]))).toBe(false);
    // One column having it is enough.
    const both = balanceSheetModel(labels, cols([plain, balancedBalance()]));
    expect(lineIds(both)).toContain("cashOutside");
    expect(lineIds(both)).toContain("supplierAdvances");
    expect(value(both, "cashOutside")).toEqual([0, 250_000]);
  });

  it("keeps one Kas dan setara kas line at 0 with no money account", () => {
    const m = balanceSheetModel(labels, cols([balancedBalance({ cash: [], cashOutside: 0n })]));
    expect(flattenRows(m).find((f) => f.row.id === "cash")?.row.kind).toBe("line");
    expect(value(m, "cash")).toEqual([0]);
  });
});
