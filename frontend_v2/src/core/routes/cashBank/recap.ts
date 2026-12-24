import { addDays, dateNames, formatShortDate, fromIsoDate, type Lang, type Ymd } from "@wargasipil/san-ui-kit";

import type { FinanceReportRow } from "@gen/finance_iface/v1/finance_pb";

import { CUSTOM, type DayRange } from "../../lib/period";
import { type StatementPeriod, statementWindow } from "./statementFilter";

// Rekap (P7): the old Laporan keuangan — money in and out of one account or
// of every account, per day or per month over a range, read from
// GetFinanceReport. Each row runs opening → each kind of movement → change →
// closing (opening + change = closing); a Total row covers the range; a
// transfer between two accounts in the same recap nets to 0. Pure functions,
// unit-tested.

export type Grain = "day" | "month";
export const grains: readonly Grain[] = ["day", "month"];

export type RecapPreset = "thisMonth" | "lastMonth" | "last3Months" | "thisYear";
export const recapPresets: readonly RecapPreset[] = ["thisMonth", "lastMonth", "last3Months", "thisYear"];

export interface RecapPeriod {
  preset: RecapPreset | typeof CUSTOM;
  range: DayRange | null;
}

export const firstRecapPeriod: RecapPeriod = { preset: "thisMonth", range: null };

// MAX_DAYS is the longest range the server reports (366 days + the day the
// range ends on, finance.range_too_long past it).
export const MAX_DAYS = 366;

const DAY = 86_400;

// recapWindow is the period as the report's [from, to) unix window. A range
// longer than MAX_DAYS keeps its last MAX_DAYS days (capped says so).
export function recapWindow(p: RecapPeriod, today: Ymd): { from: number; to: number; capped: boolean } {
  const w = statementWindow(p as StatementPeriod, today);
  if (w.to - w.from > MAX_DAYS * DAY + DAY) {
    // keep whole local days: count back from the last day
    const lastDay = p.range ? p.range.to : today;
    const first = addDays(lastDay, -(MAX_DAYS - 1));
    const from = Math.floor(new Date(first.year, first.month - 1, first.day).getTime() / 1000);
    return { from, to: w.to, capped: true };
  }
  return { ...w, capped: false };
}

// The movement columns in the order the table and the CSV show them: what
// the old report showed, plus other income and expenses, and money suppliers
// paid back (card RF1; the server sent it, the table left it out).
export const MOVEMENTS = [
  "openingEntries",
  "sales",
  "receivables",
  "saleRefunds",
  "supplierPayments",
  "supplierRefunds",
  "transfers",
  "capital",
  "income",
  "expenses",
  "adjustments",
  "fixedAssets",
  "taxPayments",
] as const satisfies readonly (keyof FinanceReportRow)[];

export type Movement = (typeof MOVEMENTS)[number];

export type ReportRowLike = Pick<FinanceReportRow, "period" | "openingBalance" | "change" | "closingBalance" | Movement>;

// shownMovements are the columns the table shows: only kinds that moved in
// some row of the range (a quiet column would only add zeros). The CSV keeps
// every column. A transfer that nets to 0 over the range still shows when a
// day had one.
export function shownMovements(rows: readonly ReportRowLike[]): Movement[] {
  return MOVEMENTS.filter((m) => rows.some((r) => r[m] !== 0n));
}

// periodName is how a row's period reads: "8 Des 2026" for a day,
// "Desember 2026" for a month.
export function periodName(period: string, lang: Lang): string {
  if (/^\d{4}-\d{2}$/.test(period)) {
    const [y, m] = period.split("-").map(Number) as [number, number];
    return `${dateNames[lang].monthsLong[m - 1]} ${y}`;
  }
  const d = fromIsoDate(period);
  return d ? formatShortDate(d, lang) : period;
}

export interface RecapTotals {
  opening: bigint;
  change: bigint;
  closing: bigint;
  // money in and out over the range (out as a positive number): the sum of
  // the positive and of the negative movement figures of every row.
  moneyIn: bigint;
  moneyOut: bigint;
}

export function recapTotals(rows: readonly ReportRowLike[], total: ReportRowLike | undefined): RecapTotals {
  let moneyIn = 0n;
  let moneyOut = 0n;
  for (const r of rows) {
    for (const m of MOVEMENTS) {
      const v = r[m];
      if (v > 0n) moneyIn += v;
      else moneyOut -= v;
    }
  }
  return {
    opening: total?.openingBalance ?? rows[0]?.openingBalance ?? 0n,
    change: total?.change ?? 0n,
    closing: total?.closingBalance ?? rows[rows.length - 1]?.closingBalance ?? 0n,
    moneyIn,
    moneyOut,
  };
}

// RecapCsvRow is one CSV line: the period's name, then plain numbers.
export type RecapCsvRow = Record<string, string>;

// recapCsv: every period, then the Total row, every movement column, numbers
// plain and signed (+ in, − out) as the server reports them.
export function recapCsv(
  rows: readonly ReportRowLike[],
  total: ReportRowLike | undefined,
  names: { total: string; period(p: string): string },
): RecapCsvRow[] {
  const all = total ? [...rows, { ...total, period: "" }] : [...rows];
  return all.map((r) => ({
    period: r.period ? names.period(r.period) : names.total,
    opening: String(r.openingBalance),
    ...Object.fromEntries(MOVEMENTS.map((m) => [m, String(r[m])])),
    change: String(r.change),
    closing: String(r.closingBalance),
  }));
}

// moved: a period had any movement (a phone lists only those, quiet days
// would be a long run of zero cards).
export const moved = (r: ReportRowLike) => r.change !== 0n || MOVEMENTS.some((m) => r[m] !== 0n);
