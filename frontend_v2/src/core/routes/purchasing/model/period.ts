import { CUSTOM, type DayRange, localWindow, type UnixWindow } from "../../../lib/period";

// The list's period: this month, last month, this year, all time, or a range
// of the user's own (CUSTOM), as ListPurchaseOrders' window [from, to) in
// unix seconds, shop-local, over the date the list filters on (DateField:
// the day the order was made, or the day goods came in). "Perlu tindakan"
// ignores it: an order waiting on the shop must not hide because it is old
// (a bill past due).

export type Period = "month" | "last" | "year" | "all";
export const PERIODS: readonly Period[] = ["month", "last", "year", "all"];

export type PeriodSel = Period | typeof CUSTOM;
export const isPeriodSel = (v: string | null): v is PeriodSel => v === CUSTOM || (!!v && (PERIODS as readonly string[]).includes(v));

// DateField: which date the period reads (ListPurchaseOrders date_field).
export type DateField = "created" | "received";
export const DATE_FIELDS: readonly DateField[] = ["created", "received"];
export const isDateField = (v: string | null): v is DateField => !!v && (DATE_FIELDS as readonly string[]).includes(v);

const at = (y: number, m: number) => BigInt(Math.floor(new Date(y, m - 1, 1).getTime() / 1000));

export function periodWindow(p: Period, now: Date = new Date()): UnixWindow {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (p === "all") return { fromUnix: 0n, toUnix: 0n };
  if (p === "year") return { fromUnix: at(y, 1), toUnix: at(y + 1, 1) };
  if (p === "month") return { fromUnix: at(y, m), toUnix: m === 12 ? at(y + 1, 1) : at(y, m + 1) };
  return m === 1 ? { fromUnix: at(y - 1, 12), toUnix: at(y, 1) } : { fromUnix: at(y, m - 1), toUnix: at(y, m) };
}

// windowOf: a quick choice or a custom range (a custom one without its days,
// from a hand-edited URL, covers everything rather than nothing).
export function windowOf(p: PeriodSel, range: DayRange | null = null, now?: Date): UnixWindow {
  if (p === CUSTOM) return range ? localWindow(range) : periodWindow("all");
  return periodWindow(p, now);
}

// listWindow: the window a chip lists under; "Perlu tindakan" = all time.
export const listWindow = (p: PeriodSel, action: boolean, now?: Date, range: DayRange | null = null) =>
  action ? periodWindow("all") : windowOf(p, range, now);

// todayIso is the shop's day as YYYY-MM-DD (local, not UTC).
export function todayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
