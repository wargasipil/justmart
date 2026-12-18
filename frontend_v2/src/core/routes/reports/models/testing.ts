import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { flattenRows, type StatementModel } from "@wargasipil/san-ui-kit";

import {
  type BalanceSheet,
  BalanceSheetSchema,
  type GetFinancialStatementsResponse,
  GetFinancialStatementsResponseSchema,
  type IncomeStatement,
  IncomeStatementSchema,
  type StatementSettings,
  StatementSettingsSchema,
} from "@gen/finance_iface/v1/statement_pb";

import type { Column, Labels } from "./shared";
import id from "../texts.id.json";

// Test helpers for the model builders (not shipped code paths).

// labels names a row by its key, so tests can read them back; a noted line
// reads "<key> (<note>)".
export const labels: Labels = { text: (k) => k, noted: (label, n) => `${label} (${n})` };

// idLabels reads the screen's Indonesian texts like i18next does ({{var}}),
// for tests that check the wording itself (the CaLK policies). A missing key
// comes back as the key.
export const idLabels: Labels = {
  text: (key, vars = {}) => {
    let node: unknown = id;
    for (const p of key.split(".")) node = (node as Record<string, unknown> | undefined)?.[p];
    if (typeof node !== "string") return key;
    return node.replace(/\{\{(\w+)\}\}/g, (_, v: string) => String(vars[v] ?? ""));
  },
  noted: (label, n) => `${label} (${n})`,
};

export function cols<D>(data: readonly D[]): Column<D>[] {
  return data.map((d, i) => ({ column: { id: i === 0 ? "now" : "before", label: `col${i}` }, data: d }));
}

// lineIds lists the ids of the model's lines in reading order.
export function lineIds(m: StatementModel): string[] {
  return flattenRows(m)
    .filter((f) => f.row.kind === "line")
    .map((f) => f.row.id);
}

// rowIds lists every row id (sections, groups, lines, subtotals, totals) in
// reading order.
export function rowIds(m: StatementModel): string[] {
  return flattenRows(m).map((f) => f.row.id);
}

// labelOf is the label of a row.
export function labelOf(m: StatementModel, rowId: string): string | undefined {
  return flattenRows(m).find((f) => f.row.id === rowId)?.row.label;
}

// ----- A consistent period (the server's figures agree with each other) -----
//
// Balance sheet as of the end:
//   cash 1,000,000 + 4,000,000 + outside 250,000 = 5,250,000; receivables
//   300,000; inventory 6,000,000; advances 150,000 -> current 11,700,000;
//   fixed assets 12,000,000 − 2,000,000 = 10,000,000 -> assets 21,700,000;
//   payables 1,200,000 + tax 50,000 = 1,250,000;
//   equity 18,000,000 − 500,000 + 1,950,000 + 1,000,000 = 20,450,000;
//   liabilities + equity 21,700,000.
// Profit and loss:
//   10,000,000 − 200,000 = 9,800,000; − 6,000,000 = 3,800,000;
//   opex 1,500,000 + 1,000,000 + 6,500 + 43,500 + 200,000 = 2,750,000
//   -> 1,050,000; other 10,000 + 5,000 − 2,000 − 14,000 = −1,000
//   -> 1,049,000; tax 49,000 -> net profit 1,000,000.
export function balancedBalance(patch: MessageInitShape<typeof BalanceSheetSchema> = {}): BalanceSheet {
  return create(BalanceSheetSchema, {
    cash: [
      { accountId: "a1", name: "Laci kasir", balance: 1_000_000n },
      { accountId: "a2", name: "BCA", balance: 4_000_000n },
    ],
    cashOutside: 250_000n,
    totalCash: 5_250_000n,
    receivables: 300_000n,
    inventory: 6_000_000n,
    supplierAdvances: 150_000n,
    totalCurrentAssets: 11_700_000n,
    fixedAssetsCost: 12_000_000n,
    accumulatedDepreciation: 2_000_000n,
    totalFixedAssets: 10_000_000n,
    totalAssets: 21_700_000n,
    payables: 1_200_000n,
    taxPayable: 50_000n,
    totalLiabilities: 1_250_000n,
    capital: 18_000_000n,
    drawings: 500_000n,
    retainedEarnings: 1_950_000n,
    currentProfit: 1_000_000n,
    totalEquity: 20_450_000n,
    totalLiabilitiesEquity: 21_700_000n,
    balanced: true,
    ...patch,
  });
}

export function sampleIncome(patch: MessageInitShape<typeof IncomeStatementSchema> = {}): IncomeStatement {
  return create(IncomeStatementSchema, {
    goodsSales: 10_000_000n,
    serviceFees: 0n,
    serviceCharges: 0n,
    salesReturns: 200_000n,
    netRevenue: 9_800_000n,
    cogs: 6_000_000n,
    grossProfit: 3_800_000n,
    expenses: [
      { categoryId: "c-rent", name: "Sewa", amount: 1_500_000n },
      { categoryId: "c-pay", name: "Gaji", amount: 1_000_000n },
    ],
    transferFees: 6_500n,
    inventoryLoss: 43_500n,
    depreciation: 200_000n,
    totalOperatingExpenses: 2_750_000n,
    operatingProfit: 1_050_000n,
    otherIncome: [{ categoryId: "c-int", name: "Bunga", amount: 10_000n }],
    inventoryGain: 5_000n,
    cashDifference: -2_000n,
    assetDisposalGain: -14_000n,
    totalOther: -1_000n,
    profitBeforeTax: 1_049_000n,
    incomeTax: 49_000n,
    netProfit: 1_000_000n,
    ...patch,
  });
}

export function sampleSettings(patch: MessageInitShape<typeof StatementSettingsSchema> = {}): StatementSettings {
  return create(StatementSettingsSchema, {
    pphFinalEnabled: true,
    pphFinalRateBp: 50,
    pphFinalStartMonth: "2026-01",
    pphFinalFreeTurnover: 500_000_000n,
    npwp: "01.234.567.8-901.000",
    address: "Jl. Merdeka 1, Bandung",
    signerName: "Budi Santoso",
    signerTitle: "Pemilik",
    calkGeneral: "",
    ...patch,
  });
}

// sampleStatements is one period's whole answer, its CaLK breakdowns adding
// up to the statement lines.
export function sampleStatements(): GetFinancialStatementsResponse {
  return create(GetFinancialStatementsResponseSchema, {
    income: sampleIncome(),
    balance: balancedBalance(),
    notes: {
      receivablesByCustomer: [
        { id: "cu1", name: "Budi", amount: 200_000n },
        { id: "cu2", name: "Sari", amount: 100_000n },
      ],
      inventoryByWarehouse: [
        { id: "w1", name: "Gudang utama", amount: 5_000_000n },
        { id: "w2", name: "Toko", amount: 1_000_000n },
      ],
      advancesBySupplier: [{ id: "s1", name: "PT Alfa", amount: 150_000n }],
      payablesBySupplier: [
        { id: "s2", name: "PT Beta", amount: 800_000n },
        { id: "s3", name: "PT Gama", amount: 400_000n },
      ],
      fixedAssets: [
        { category: "Peralatan", cost: 7_000_000n, accumulatedDepreciation: 1_500_000n, bookValue: 5_500_000n, count: 2 },
        { category: "Kendaraan", cost: 5_000_000n, accumulatedDepreciation: 500_000n, bookValue: 4_500_000n, count: 1 },
      ],
      taxOwed: [
        { period: "2026-11", tax: 45_000n, paid: 25_000n, outstanding: 20_000n },
        { period: "2026-12", tax: 30_000n, outstanding: 30_000n },
      ],
      capitalOpeningBalances: 3_000_000n,
      capitalIn: 5_000_000n,
      capitalGoods: 4_000_000n,
      capitalAssets: 6_000_000n,
    },
  });
}
