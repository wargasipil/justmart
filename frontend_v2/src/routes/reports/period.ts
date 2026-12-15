import {
  addDays,
  compareYmd,
  fromIsoDate,
  isoDate,
  type PeriodKind,
  periodKinds,
  type StatementPeriod,
  type Ymd,
} from "@wargasipil/san-ui-kit";

// The statements' periods on the wire. The server takes unix seconds of
// SHOP-LOCAL midnights, [from, to): `from` is the first day 00:00, `to` the
// day after the last day 00:00. The browser's time zone is the shop's.

export interface FlowRange {
  from: number;
  to: number;
}

export interface BalanceRange {
  // asOf: the day after the period's last day, 00:00 (exclusive).
  asOf: number;
  // periodStart: 1 January of the period's year, so the equity reads
  // "Laba ditahan" (before this year) and "Laba tahun berjalan".
  periodStart: number;
}

export function unixOf(d: Ymd): number {
  return Math.floor(new Date(d.year, d.month - 1, d.day).getTime() / 1000);
}

export function flowRange(p: StatementPeriod): FlowRange {
  return { from: unixOf(p.start), to: unixOf(addDays(p.end, 1)) };
}

export function balanceRange(p: StatementPeriod): BalanceRange {
  return { asOf: unixOf(addDays(p.end, 1)), periodStart: unixOf({ year: p.end.year, month: 1, day: 1 }) };
}

// isFinal: the books are closed through the period's last day or later.
export function isFinal(p: StatementPeriod, closedThrough: string): boolean {
  return closedThrough !== "" && isoDate(p.end) <= closedThrough;
}

// isOver: the period's last day is before today (only then can it be closed).
export function isOver(p: StatementPeriod, today: Ymd): boolean {
  return compareYmd(p.end, today) < 0;
}

// closeThrough is the day CloseBooks closes through; reopenThrough the day
// ReopenBooks moves the closing back to (the day before the period starts).
export const closeThrough = (p: StatementPeriod) => isoDate(p.end);
export const reopenThrough = (p: StatementPeriod) => isoDate(addDays(p.start, -1));
// closableFrom is the first day the period can be closed.
export const closableFrom = (p: StatementPeriod) => addDays(p.end, 1);

const pad = (n: number) => String(n).padStart(2, "0");

// fileName is the Excel (CSV) file of a statement: laba-rugi-2026-12.csv,
// neraca-2026.csv, arus-kas-2026-12-13.csv; a week is named by its first day.
export function fileName(slug: string, p: StatementPeriod): string {
  const { year, month } = p.start;
  const token = p.kind === "year" ? `${year}` : p.kind === "month" ? `${year}-${pad(month)}` : isoDate(p.start);
  return `${slug}-${token}.csv`;
}

// The period the page shows: kind, a day in it, and the compare switch.
export interface PeriodChoice {
  kind: PeriodKind;
  day: Ymd;
  compare: boolean;
}

const isKind = (v: string | null): v is PeriodKind => !!v && (periodKinds as readonly string[]).includes(v);

// readChoice reads ?kind=month&date=2026-12-01&compare=0. Missing or broken
// values fall back to this month with compare on; a day after today is today.
export function readChoice(params: URLSearchParams, today: Ymd): PeriodChoice {
  const kind = params.get("kind");
  const date = fromIsoDate(params.get("date") ?? "");
  const day = date && compareYmd(date, today) <= 0 ? date : today;
  return { kind: isKind(kind) ? kind : "month", day, compare: params.get("compare") !== "0" };
}

export function writeChoice(c: PeriodChoice): URLSearchParams {
  const out = new URLSearchParams({ kind: c.kind, date: isoDate(c.day) });
  if (!c.compare) out.set("compare", "0");
  return out;
}

// hasChoice: the URL names a period (else the page uses the last one viewed).
export const hasChoice = (params: URLSearchParams) => params.has("kind") || params.has("date");
