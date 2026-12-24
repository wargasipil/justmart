import type { StatementModel, StatementRow } from "@wargasipil/san-ui-kit";

import type { IncomeStatement } from "@gen/finance_iface/v1/statement_pb";

import { NOTE } from "./notes";
import { amt, type Column, keyed, type Labels, line, nonZero } from "./shared";

// profitLossModel is the Laporan Laba Rugi (SAK EMKM), with the change column
// when two columns are given:
//   Pendapatan: Penjualan barang, Pendapatan jasa and Pendapatan servis (each
//   only when non-zero), Retur
//   penjualan (-) -> Pendapatan bersih; Beban pokok penjualan (-) -> Laba
//   kotor; Beban usaha: one line per expense category, Biaya transfer,
//   Kerugian persediaan, Beban penyusutan, Kerugian retur (supplier returns
//   settled below the goods' cost, only when non-zero) (all -) -> Jumlah beban usaha ->
//   Laba usaha; Pendapatan dan beban lain: one line per income category,
//   Selisih persediaan, Selisih kas, Laba (rugi) pelepasan aset tetap
//   (signed) -> Jumlah; Laba sebelum pajak; Beban pajak penghasilan (-);
//   total LABA BERSIH (= the API's net_profit).
// An expense or income category is keyed by its id, named by the server.
export function profitLossModel(l: Labels, cols: readonly Column<IncomeStatement>[]): StatementModel {
  const v = (f: (s: IncomeStatement) => bigint, sign = 1) => cols.map((c) => amt(f(c.data), sign));
  const fees = v((s) => s.serviceFees);
  // Pendapatan servis: a restaurant's service charge (only when non-zero).
  const service = v((s) => s.serviceCharges);
  // Kerugian retur (card RT1): only when some column has one.
  const returnLosses = v((s) => s.returnLosses, -1);
  const keyOf = (c: { categoryId: string; name: string }) => c.categoryId || c.name;
  const expenses = keyed(cols, (s) => s.expenses, keyOf, (e) => amt(e.amount, -1));
  const income = keyed(cols, (s) => s.otherIncome, keyOf, (e) => amt(e.amount));

  const revenue: StatementRow[] = [
    line("goodsSales", l.text("pl.goodsSales"), v((s) => s.goodsSales)),
    ...(nonZero(fees) ? [line("serviceFees", l.text("pl.serviceFees"), fees)] : []),
    ...(nonZero(service) ? [line("serviceCharges", l.text("pl.serviceCharges"), service)] : []),
    line("salesReturns", l.text("pl.salesReturns"), v((s) => s.salesReturns, -1)),
  ];
  const opex: StatementRow[] = [
    ...expenses.map((e) => line(`exp:${e.key}`, e.first.name, e.values)),
    line("transferFees", l.text("pl.transferFees"), v((s) => s.transferFees, -1)),
    line("inventoryLoss", l.text("pl.inventoryLoss"), v((s) => s.inventoryLoss, -1)),
    line("depreciation", l.text("pl.depreciation"), v((s) => s.depreciation, -1)),
    ...(nonZero(returnLosses) ? [line("returnLosses", l.text("pl.returnLosses"), returnLosses)] : []),
  ];
  const other: StatementRow[] = [
    ...income.map((e) => line(`inc:${e.key}`, e.first.name, e.values)),
    line("inventoryGain", l.text("pl.inventoryGain"), v((s) => s.inventoryGain)),
    line("cashDifference", l.text("pl.cashDifference"), v((s) => s.cashDifference)),
    line("assetDisposal", l.text("pl.assetDisposal"), v((s) => s.assetDisposalGain)),
  ];

  return {
    columns: cols.map((c) => c.column),
    change: cols.length > 1,
    rows: [
      { kind: "group", id: "revenue", label: l.noted(l.text("pl.revenue"), NOTE.revenue), rows: revenue },
      { kind: "subtotal", id: "netRevenue", label: l.text("pl.netRevenue"), sum: ["revenue"] },
      line("cogs", l.noted(l.text("pl.cogs"), NOTE.cogs), v((s) => s.cogs, -1)),
      { kind: "subtotal", id: "grossProfit", label: l.text("pl.grossProfit"), sum: ["netRevenue", "cogs"] },
      { kind: "group", id: "opex", label: l.noted(l.text("pl.opex"), NOTE.opex), rows: opex },
      { kind: "subtotal", id: "totalOpex", label: l.text("pl.totalOpex"), sum: ["opex"] },
      { kind: "subtotal", id: "operatingProfit", label: l.text("pl.operatingProfit"), sum: ["grossProfit", "totalOpex"] },
      { kind: "group", id: "other", label: l.text("pl.other"), rows: other },
      { kind: "subtotal", id: "totalOther", label: l.text("pl.totalOther"), sum: ["other"] },
      { kind: "subtotal", id: "profitBeforeTax", label: l.text("pl.profitBeforeTax"), sum: ["operatingProfit", "totalOther"] },
      line("incomeTax", l.noted(l.text("pl.incomeTax"), NOTE.incomeTax), v((s) => s.incomeTax, -1)),
      { kind: "total", id: "netProfit", label: l.text("pl.netProfit"), sum: ["profitBeforeTax", "incomeTax"] },
    ],
  };
}
