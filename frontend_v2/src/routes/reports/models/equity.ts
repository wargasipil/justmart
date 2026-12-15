import type { StatementModel } from "@wargasipil/san-ui-kit";

import type { EquityChanges } from "@gen/finance_iface/v1/statement_pb";

import { amt, type Column, type Labels, line } from "./shared";

// equityModel is the Laporan Perubahan Ekuitas:
//   Ekuitas awal periode: Modal awal, Saldo laba awal -> Jumlah ekuitas awal;
//   Setoran modal; Prive (-); Laba (rugi) bersih;
//   total Ekuitas akhir periode (= the API's closing_equity).
export function equityModel(l: Labels, cols: readonly Column<EquityChanges>[]): StatementModel {
  const v = (f: (s: EquityChanges) => bigint, sign = 1) => cols.map((c) => amt(f(c.data), sign));
  return {
    columns: cols.map((c) => c.column),
    change: cols.length > 1,
    rows: [
      {
        kind: "group",
        id: "opening",
        label: l.text("eq.opening"),
        rows: [
          line("openingCapital", l.text("eq.openingCapital"), v((s) => s.openingCapital)),
          line("openingRetained", l.text("eq.openingRetained"), v((s) => s.openingRetained)),
        ],
      },
      { kind: "subtotal", id: "openingEquity", label: l.text("eq.openingEquity"), sum: ["opening"] },
      line("capitalIn", l.text("eq.capitalIn"), v((s) => s.capitalIn)),
      line("drawings", l.text("eq.drawings"), v((s) => s.drawings, -1)),
      line("netProfit", l.text("eq.netProfit"), v((s) => s.netProfit)),
      { kind: "total", id: "closing", label: l.text("eq.closing"), sum: ["openingEquity", "capitalIn", "drawings", "netProfit"] },
    ],
  };
}
