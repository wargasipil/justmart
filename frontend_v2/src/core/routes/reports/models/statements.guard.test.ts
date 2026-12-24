import { type DescMessage, fromJson, ScalarType } from "@bufbuild/protobuf";
import { checkBalance, statementValues, type StatementModel } from "@wargasipil/san-ui-kit";
import { describe, expect, it } from "vitest";

import {
  BalanceSheetSchema,
  CashFlowStatementSchema,
  GetFinancialStatementsResponseSchema,
  IncomeStatementSchema,
} from "@gen/finance_iface/v1/statement_pb";

import { balanceSheetModel } from "./balanceSheet";
import { calkModel, noteLine, noteTotal } from "./calk";
import { cashFlowModel } from "./cashFlow";
import { NOTE } from "./notes";
import { profitLossModel } from "./profitLoss";
import fixture from "./testdata/statements-supplier-returns.json";
import { balancedBalance, cols, idLabels, labels, lineIds, sampleIncome, sampleSettings } from "./testing";

// The guard of card RF1: the statements on screen (and so their print and
// Excel export, which render the same model) must show every figure the
// server sends. The fixture is the server's own answer for a shop whose
// supplier returns were settled every way (written and kept honest by the Go
// test TestStatements_SupplierReturnsFixture, RPT-29).

const res = fromJson(GetFinancialStatementsResponseSchema, fixture);
const value = (m: StatementModel, id: string) => statementValues(m).get(id)?.[0] ?? 0;

// Where each number the server sends sits on the statement: the row id and
// its sign there (costs and money out are positive on the wire, negative on
// the statement). A new int64 field on the server fails the test below until
// it is placed here AND on the statement.
type Placement = Record<string, readonly [row: string, sign: 1 | -1]>;

const INCOME: Placement = {
  goodsSales: ["goodsSales", 1],
  serviceFees: ["serviceFees", 1],
  serviceCharges: ["serviceCharges", 1],
  salesReturns: ["salesReturns", -1],
  netRevenue: ["netRevenue", 1],
  cogs: ["cogs", -1],
  grossProfit: ["grossProfit", 1],
  transferFees: ["transferFees", -1],
  inventoryLoss: ["inventoryLoss", -1],
  depreciation: ["depreciation", -1],
  returnLosses: ["returnLosses", -1],
  totalOperatingExpenses: ["totalOpex", -1],
  operatingProfit: ["operatingProfit", 1],
  inventoryGain: ["inventoryGain", 1],
  cashDifference: ["cashDifference", 1],
  assetDisposalGain: ["assetDisposal", 1],
  totalOther: ["totalOther", 1],
  profitBeforeTax: ["profitBeforeTax", 1],
  incomeTax: ["incomeTax", -1],
  netProfit: ["netProfit", 1],
};

const BALANCE: Placement = {
  cashOutside: ["cashOutside", 1],
  totalCash: ["cash", 1],
  receivables: ["receivables", 1],
  inventory: ["inventory", 1],
  supplierAdvances: ["supplierAdvances", 1],
  supplierReceivables: ["supplierReceivables", 1],
  returnsInTransit: ["returnsInTransit", 1],
  supplierCredit: ["supplierCredit", 1],
  totalCurrentAssets: ["totalCurrent", 1],
  fixedAssetsCost: ["fixedCost", 1],
  accumulatedDepreciation: ["accumulated", -1],
  totalFixedAssets: ["totalFixed", 1],
  totalAssets: ["totalAssets", 1],
  payables: ["payables", 1],
  taxPayable: ["taxPayable", 1],
  totalLiabilities: ["totalLiabilities", 1],
  capital: ["capital", 1],
  drawings: ["drawings", -1],
  retainedEarnings: ["retained", 1],
  currentProfit: ["currentProfit", 1],
  totalEquity: ["totalEquity", 1],
  totalLiabilitiesEquity: ["totalLe", 1],
};

const CASH_FLOW: Placement = {
  openingCash: ["openingCash", 1],
  receiptsFromCustomers: ["receipts", 1],
  refundsToCustomers: ["refunds", -1],
  paymentsToSuppliers: ["suppliers", -1],
  refundsFromSuppliers: ["supplierRefunds", 1],
  expensesPaid: ["expenses", -1],
  otherIncome: ["otherIncome", 1],
  taxesPaid: ["taxesPaid", -1],
  cashDifference: ["cashDifference", 1],
  operating: ["netOperating", 1],
  fixedAssetsBought: ["assetsBought", -1],
  fixedAssetsSold: ["assetsSold", 1],
  investing: ["netInvesting", 1],
  capitalIn: ["capitalIn", 1],
  drawings: ["drawings", -1],
  financing: ["netFinancing", 1],
  netChange: ["netChange", 1],
  closingCash: ["closingCash", 1],
};

// int64Fields: the single int64 fields of a message (its figures).
const int64Fields = (schema: DescMessage) => schema.fields.filter((f) => f.fieldKind === "scalar" && f.scalar === ScalarType.INT64).map((f) => f.localName);

// expectPlaced checks each figure of `data` against its row on the model.
function expectPlaced(m: StatementModel, data: object, placement: Placement) {
  for (const [field, [row, sign]] of Object.entries(placement)) {
    const want = sign * Number((data as Record<string, bigint>)[field]) || 0;
    expect({ field, row, value: value(m, row) }).toEqual({ field, row, value: want });
  }
}

describe("statements on screen vs the server", () => {
  it("place every figure the server sends (a new field fails until it is shown) @RPT-31", () => {
    expect(int64Fields(IncomeStatementSchema).sort()).toEqual(Object.keys(INCOME).sort());
    expect(int64Fields(BalanceSheetSchema).sort()).toEqual(Object.keys(BALANCE).sort());
    expect(int64Fields(CashFlowStatementSchema).sort()).toEqual(Object.keys(CASH_FLOW).sort());
    // The hand-made samples (no supplier returns) still land on their rows.
    expectPlaced(profitLossModel(labels, cols([sampleIncome()])), sampleIncome(), INCOME);
    expectPlaced(balanceSheetModel(labels, cols([balancedBalance()])), balancedBalance(), BALANCE);
  });

  it("show a shop's supplier returns: Laba bersih, a balanced Posisi keuangan and Kas akhir match the server @RPT-30", () => {
    const pl = profitLossModel(labels, cols([res.income!]));
    const bs = balanceSheetModel(labels, cols([res.balance!]));
    const cf = cashFlowModel(labels, cols([res.cashFlow!]));
    expectPlaced(pl, res.income!, INCOME);
    expectPlaced(bs, res.balance!, BALANCE);
    expectPlaced(cf, res.cashFlow!, CASH_FLOW);

    expect(value(pl, "netProfit")).toBe(Number(res.income!.netProfit));
    expect(value(pl, "returnLosses")).toBe(-700);
    expect(lineIds(pl)).toContain("returnLosses");

    expect(checkBalance(statementValues(bs).get("totalAssets")!, statementValues(bs).get("totalLe")!).balanced).toBe(true);
    expect(value(bs, "totalAssets")).toBe(Number(res.balance!.totalAssets));
    expect(value(bs, "supplierReceivables")).toBe(2000);
    expect(lineIds(bs)).toEqual(expect.arrayContaining(["returnsInTransit", "supplierCredit"]));

    expect(value(cf, "supplierRefunds")).toBe(2000);
    expect(value(cf, "closingCash")).toBe(Number(res.cashFlow!.closingCash));
  });

  it("explain Piutang pemasok and Kerugian retur in the CaLK, each note adding up to its line @RPT-30", () => {
    const notes = calkModel(idLabels, { statements: res, settings: sampleSettings(), company: "Toko", period: "Desember 2026", lang: "id" });
    for (const n of notes.filter((x) => x.n >= NOTE.cash)) {
      expect({ note: n.id, total: noteTotal(n) }).toEqual({ note: n.id, total: noteLine(res, n.id) });
    }
    const sr = notes.find((n) => n.id === "supplierReceivables")!;
    expect(sr.n).toBe(15);
    expect(sr.title).toBe("Piutang pemasok");
    expect(sr.rows).toHaveLength(1);
    expect(sr.paragraphs.join(" ")).toContain("barang retur dalam perjalanan");
    expect(notes.find((n) => n.id === "opex")!.rows.map((r) => r.id)).toContain("returnLosses");
  });

  it("leave the supplier-return lines out of a shop that has none", () => {
    const pl = profitLossModel(labels, cols([sampleIncome()]));
    const bs = balanceSheetModel(labels, cols([balancedBalance()]));
    expect(lineIds(pl)).not.toContain("returnLosses");
    expect(lineIds(bs)).not.toContain("returnsInTransit");
  });
});
