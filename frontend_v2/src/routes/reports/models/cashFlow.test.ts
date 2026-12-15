import { create } from "@bufbuild/protobuf";
import { statementValues, type StatementModel } from "@wargasipil/san-ui-kit";
import { describe, expect, it } from "vitest";

import { CashFlowStatementSchema, EquityChangesSchema } from "@gen/finance_iface/v1/statement_pb";

import { cashFlowModel } from "./cashFlow";
import { equityModel } from "./equity";
import { cols, labels, lineIds } from "./testing";

const value = (m: StatementModel, id: string) => statementValues(m).get(id);

// 2,000 + (5,000 − 100 − 3,000 − 150 + 400 − 75 − 20) + (−1,000 + 200)
// + (950 − 300) = 3,905, as the server's CashFlowStatement gives it (money
// out positive).
const flow = create(CashFlowStatementSchema, {
  openingCash: 2_000n,
  receiptsFromCustomers: 5_000n,
  refundsToCustomers: 100n,
  paymentsToSuppliers: 3_000n,
  expensesPaid: 150n,
  otherIncome: 400n,
  taxesPaid: 75n,
  cashDifference: -20n,
  operating: 2_055n,
  fixedAssetsBought: 1_000n,
  fixedAssetsSold: 200n,
  investing: -800n,
  capitalIn: 950n,
  drawings: 300n,
  financing: 650n,
  netChange: 1_905n,
  closingCash: 3_905n,
});

describe("cashFlowModel", () => {
  it("counts what credit customers paid later as money from customers @CREDIT-21", () => {
    // The server's receipts include credit-sale payments (and down payments).
    const credit = create(CashFlowStatementSchema, { openingCash: 1_000n, receiptsFromCustomers: 1_700n, operating: 1_700n, netChange: 1_700n, closingCash: 2_700n });
    const m = cashFlowModel(labels, cols([credit]));
    expect(value(m, "receipts")).toEqual([1_700]);
    expect(value(m, "closingCash")).toEqual([2_700]);
  });

  it("negates money out and adds up to the server's subtotals and closing cash", () => {
    const m = cashFlowModel(labels, cols([flow]));
    expect(value(m, "refunds")).toEqual([-100]);
    expect(value(m, "suppliers")).toEqual([-3_000]);
    expect(value(m, "expenses")).toEqual([-150]);
    expect(value(m, "taxesPaid")).toEqual([-75]);
    expect(value(m, "assetsBought")).toEqual([-1_000]);
    expect(value(m, "drawings")).toEqual([-300]);
    expect(value(m, "netOperating")).toEqual([Number(flow.operating)]);
    expect(value(m, "netInvesting")).toEqual([Number(flow.investing)]);
    expect(value(m, "netFinancing")).toEqual([Number(flow.financing)]);
    expect(value(m, "netChange")).toEqual([Number(flow.netChange)]);
    expect(value(m, "closingCash")).toEqual([Number(flow.closingCash)]);
  });

  it("has operating, investing and financing in that order", () => {
    expect(lineIds(cashFlowModel(labels, cols([flow])))).toEqual([
      "receipts",
      "refunds",
      "suppliers",
      "expenses",
      "otherIncome",
      "taxesPaid",
      "cashDifference",
      "assetsBought",
      "assetsSold",
      "capitalIn",
      "drawings",
      "openingCash",
    ]);
  });
});

describe("equityModel", () => {
  it("goes from the opening equity to the server's closing equity", () => {
    // (10,000 + 1,500) + 2,000 − 700 + 900 = 13,700
    const e = create(EquityChangesSchema, {
      openingCapital: 10_000n,
      openingRetained: 1_500n,
      openingEquity: 11_500n,
      capitalIn: 2_000n,
      drawings: 700n,
      netProfit: 900n,
      closingEquity: 13_700n,
    });
    const m = equityModel(labels, cols([e]));
    expect(value(m, "openingEquity")).toEqual([11_500]);
    expect(value(m, "drawings")).toEqual([-700]);
    expect(value(m, "closing")).toEqual([Number(e.closingEquity)]);
    expect(lineIds(m)).toEqual(["openingCapital", "openingRetained", "capitalIn", "drawings", "netProfit"]);
  });

  it("carries a loss through", () => {
    const e = create(EquityChangesSchema, { openingCapital: 5_000n, openingRetained: -1_000n, netProfit: -300n, closingEquity: 3_700n });
    expect(value(equityModel(labels, cols([e])), "closing")).toEqual([3_700]);
  });
});
