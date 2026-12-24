import type { StatementModel, StatementRow } from "@wargasipil/san-ui-kit";

import type { BalanceSheet } from "@gen/finance_iface/v1/statement_pb";

import { NOTE } from "./notes";
import { amt, type Column, keyed, type Labels, line, nonZero } from "./shared";

// balanceSheetModel is the Laporan Posisi Keuangan (SAK EMKM), stacked, as of
// each column's last day:
//   ASET
//     Aset lancar: Kas dan setara kas (one line per money account, plus "Kas
//     di luar akun" only when non-zero), Piutang usaha, Persediaan, Uang muka
//     pembelian (only when non-zero), Piutang pemasok (card RT1, only when
//     non-zero: Barang retur dalam perjalanan + Saldo di pemasok) -> Jumlah
//     aset lancar;
//     Aset tetap: Harga perolehan, Akumulasi penyusutan (-) -> Jumlah aset
//     tetap;
//   JUMLAH ASET;
//   LIABILITAS: Utang usaha, Utang pajak -> Jumlah liabilitas;
//   EKUITAS: Modal, Prive (-), Saldo laba, Laba periode berjalan -> Jumlah
//   ekuitas;
//   JUMLAH LIABILITAS DAN EKUITAS, and the check line under it ("Seimbang").
// The lines a CaLK note explains carry its number. An account in one column
// only is null (an empty cell) in the other.
export function balanceSheetModel(l: Labels, cols: readonly Column<BalanceSheet>[]): StatementModel {
  const v = (f: (s: BalanceSheet) => bigint, sign = 1) => cols.map((c) => amt(f(c.data), sign));
  const accounts = keyed(cols, (s) => s.cash, (a) => a.accountId, (a) => amt(a.balance));
  const outside = v((s) => s.cashOutside);
  const advances = v((s) => s.supplierAdvances);
  // Piutang pemasok (card RT1): goods sent back and not settled yet + the
  // supplier credit. Its two parts add up to the server's supplier_receivables.
  const inTransit = v((s) => s.returnsInTransit);
  const credit = v((s) => s.supplierCredit);
  const supplierReceivables: StatementRow[] =
    nonZero(inTransit) || nonZero(credit)
      ? [
          {
            kind: "group",
            id: "supplierReceivables",
            label: l.noted(l.text("bs.supplierReceivables"), NOTE.supplierReceivables),
            rows: [line("returnsInTransit", l.text("bs.returnsInTransit"), inTransit), line("supplierCredit", l.text("bs.supplierCredit"), credit)],
          },
        ]
      : [];

  const cashLabel = l.noted(l.text("bs.cash"), NOTE.cash);
  const cashLines = [
    ...accounts.map((a) => line(`cash:${a.key}`, a.first.name, a.values)),
    ...(nonZero(outside) ? [line("cashOutside", l.text("bs.cashOutside"), outside)] : []),
  ];
  // With no money account at all the group is one Kas dan setara kas line.
  const cash: StatementRow =
    cashLines.length > 0 ? { kind: "group", id: "cash", label: cashLabel, rows: cashLines } : line("cash", cashLabel, cols.map(() => 0));

  return {
    columns: cols.map((c) => c.column),
    check: { a: "totalAssets", b: "totalLe" },
    rows: [
      {
        kind: "section",
        id: "assets",
        label: l.text("bs.assets"),
        rows: [
          {
            kind: "group",
            id: "current",
            label: l.text("bs.current"),
            rows: [
              cash,
              line("receivables", l.noted(l.text("bs.receivables"), NOTE.receivables), v((s) => s.receivables)),
              line("inventory", l.noted(l.text("bs.inventory"), NOTE.inventory), v((s) => s.inventory)),
              ...(nonZero(advances) ? [line("supplierAdvances", l.noted(l.text("bs.supplierAdvances"), NOTE.advances), advances)] : []),
              ...supplierReceivables,
            ],
          },
          { kind: "subtotal", id: "totalCurrent", label: l.text("bs.totalCurrent"), sum: ["current"] },
          {
            kind: "group",
            id: "fixed",
            label: l.noted(l.text("bs.fixed"), NOTE.fixedAssets),
            rows: [
              line("fixedCost", l.text("bs.fixedCost"), v((s) => s.fixedAssetsCost)),
              line("accumulated", l.text("bs.accumulated"), v((s) => s.accumulatedDepreciation, -1)),
            ],
          },
          { kind: "subtotal", id: "totalFixed", label: l.text("bs.totalFixed"), sum: ["fixed"] },
          { kind: "total", id: "totalAssets", label: l.text("bs.totalAssets"), sum: ["totalCurrent", "totalFixed"] },
        ],
      },
      {
        kind: "section",
        id: "liabilities",
        label: l.text("bs.liabilities"),
        rows: [
          line("payables", l.noted(l.text("bs.payables"), NOTE.payables), v((s) => s.payables)),
          line("taxPayable", l.noted(l.text("bs.taxPayable"), NOTE.taxPayable), v((s) => s.taxPayable)),
          { kind: "subtotal", id: "totalLiabilities", label: l.text("bs.totalLiabilities"), sum: ["liabilities"] },
        ],
      },
      {
        kind: "section",
        id: "equity",
        label: l.text("bs.equity"),
        rows: [
          line("capital", l.noted(l.text("bs.capital"), NOTE.capital), v((s) => s.capital)),
          line("drawings", l.text("bs.drawings"), v((s) => s.drawings, -1)),
          line("retained", l.text("bs.retained"), v((s) => s.retainedEarnings)),
          line("currentProfit", l.text("bs.currentProfit"), v((s) => s.currentProfit)),
          { kind: "subtotal", id: "totalEquity", label: l.text("bs.totalEquity"), sum: ["equity"] },
        ],
      },
      { kind: "total", id: "totalLe", label: l.text("bs.totalLe"), sum: ["totalLiabilities", "totalEquity"] },
    ],
  };
}

// hasCashOutside: some column has money outside the Keuangan accounts (the
// page then adds the note that explains it).
export const hasCashOutside = (cols: readonly Column<BalanceSheet>[]) => cols.some((c) => c.data.cashOutside !== 0n);
