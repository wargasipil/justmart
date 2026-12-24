import type { Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { MoneyTxn } from "./model";
import { whenText, whoText } from "./statementColumns";
import { describe, fullText } from "./words";

// The Mutasi download (card HS1): the movements of the filter on screen
// (period, Jenis, Oleh), every page, as a CSV that opens in Excel, with the
// Oleh column ("" when nobody was recorded).

export type StatementCsvRow = Record<"time" | "description" | "who" | "amount" | "balance", string>;

export function statementCsv(rows: readonly MoneyTxn[], t: TFunction, lang: Lang): StatementCsvRow[] {
  return rows.map((txn) => ({
    time: whenText(txn.occurredAt, lang),
    description: fullText(describe(txn, t)),
    who: whoText(t, txn),
    amount: String(txn.amount),
    balance: String(txn.balanceAfter),
  }));
}
