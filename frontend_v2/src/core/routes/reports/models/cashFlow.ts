import type { StatementModel } from "@wargasipil/san-ui-kit";

import type { CashFlowStatement } from "@gen/finance_iface/v1/statement_pb";

import { amt, type Column, type Labels, line, nonZero } from "./shared";

// cashFlowModel is the Laporan Arus Kas (direct method), from the server's
// CashFlowStatement (Keuangan's money accounts; money out is POSITIVE there
// and negated here):
//   operasi: Penerimaan dari pelanggan (cash sales, down payments and what
//   credit customers paid later), Pengembalian ke pelanggan (-), Pembayaran
//   ke pemasok (-), Uang kembali dari pemasok (Uang kembali on a supplier
//   return + Cairkan saldo, card RT1, only when non-zero), Pembayaran beban
//   (-, transfer fees included), Pemasukan
//   lain, Pembayaran pajak (-), Selisih kas & bank (signed) -> subtotal;
//   investasi: Pembelian aset tetap (-), Penjualan aset tetap -> subtotal;
//   pendanaan: Setoran modal (opening balances of accounts included), Prive
//   (-) -> subtotal;
//   Kenaikan (penurunan) kas bersih; Kas awal periode; total Kas akhir
//   periode (= the server's closing cash).
export function cashFlowModel(l: Labels, cols: readonly Column<CashFlowStatement>[]): StatementModel {
  const v = (f: (s: CashFlowStatement) => bigint, sign = 1) => cols.map((c) => amt(f(c.data), sign));
  const supplierRefunds = v((s) => s.refundsFromSuppliers);
  return {
    columns: cols.map((c) => c.column),
    change: cols.length > 1,
    rows: [
      {
        kind: "group",
        id: "operating",
        label: l.text("cf.operating"),
        rows: [
          line("receipts", l.text("cf.receipts"), v((s) => s.receiptsFromCustomers)),
          line("refunds", l.text("cf.refunds"), v((s) => s.refundsToCustomers, -1)),
          line("suppliers", l.text("cf.suppliers"), v((s) => s.paymentsToSuppliers, -1)),
          ...(nonZero(supplierRefunds) ? [line("supplierRefunds", l.text("cf.supplierRefunds"), supplierRefunds)] : []),
          line("expenses", l.text("cf.expenses"), v((s) => s.expensesPaid, -1)),
          line("otherIncome", l.text("cf.otherIncome"), v((s) => s.otherIncome)),
          line("taxesPaid", l.text("cf.taxesPaid"), v((s) => s.taxesPaid, -1)),
          line("cashDifference", l.text("cf.cashDifference"), v((s) => s.cashDifference)),
        ],
      },
      { kind: "subtotal", id: "netOperating", label: l.text("cf.netOperating"), sum: ["operating"] },
      {
        kind: "group",
        id: "investing",
        label: l.text("cf.investing"),
        rows: [
          line("assetsBought", l.text("cf.assetsBought"), v((s) => s.fixedAssetsBought, -1)),
          line("assetsSold", l.text("cf.assetsSold"), v((s) => s.fixedAssetsSold)),
        ],
      },
      { kind: "subtotal", id: "netInvesting", label: l.text("cf.netInvesting"), sum: ["investing"] },
      {
        kind: "group",
        id: "financing",
        label: l.text("cf.financing"),
        rows: [
          line("capitalIn", l.text("cf.capitalIn"), v((s) => s.capitalIn)),
          line("drawings", l.text("cf.drawings"), v((s) => s.drawings, -1)),
        ],
      },
      { kind: "subtotal", id: "netFinancing", label: l.text("cf.netFinancing"), sum: ["financing"] },
      { kind: "subtotal", id: "netChange", label: l.text("cf.netChange"), sum: ["netOperating", "netInvesting", "netFinancing"] },
      line("openingCash", l.text("cf.openingCash"), v((s) => s.openingCash)),
      { kind: "total", id: "closingCash", label: l.text("cf.closingCash"), sum: ["netChange", "openingCash"] },
    ],
  };
}
