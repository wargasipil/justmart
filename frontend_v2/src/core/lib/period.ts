import { addDays, compareYmd, formatRange, formatShortDate, fromIsoDate, isoDate, type Lang, type Ymd } from "@wargasipil/san-ui-kit";

// The find-by-date model every list shares (Pesanan, Restok, Mutasi stok,
// Batch): a page keeps its own quick choices ("Hari ini", "Bulan ini") and
// adds CUSTOM, a from–to range of days the user picks on the kit's
// DateRangePicker. A range is whole days, both ends included; the server
// takes it as [from, to) in unix seconds.

export const CUSTOM = "custom";

export interface DayRange {
  from: Ymd;
  to: Ymd;
}

export interface UnixWindow {
  fromUnix: bigint;
  toUnix: bigint;
}

// dayRange puts two picked days in order.
export function dayRange(a: Ymd, b: Ymd): DayRange {
  return compareYmd(a, b) <= 0 ? { from: a, to: b } : { from: b, to: a };
}

const sec = (ms: number) => BigInt(Math.floor(ms / 1000));

// localWindow is a range over a TIMESTAMP column (a sale's time, a
// movement's, an order's): local midnight of the first day up to local
// midnight after the last.
export function localWindow(r: DayRange): UnixWindow {
  const to = addDays(r.to, 1);
  return {
    fromUnix: sec(new Date(r.from.year, r.from.month - 1, r.from.day).getTime()),
    toUnix: sec(new Date(to.year, to.month - 1, to.day).getTime()),
  };
}

// utcWindow is a range over a DATE column (a lot's expiry), which the server
// keeps as UTC midnight: shifting it by the shop's zone would move the day.
export function utcWindow(r: DayRange): UnixWindow {
  const to = addDays(r.to, 1);
  return {
    fromUnix: sec(Date.UTC(r.from.year, r.from.month - 1, r.from.day)),
    toUnix: sec(Date.UTC(to.year, to.month - 1, to.day)),
  };
}

// intersect is where two windows overlap (0 = an open end). Two that do not
// overlap give an empty window (from = to), which the server answers with
// no rows, never with everything.
export function intersect(a: UnixWindow, b: UnixWindow): UnixWindow {
  const lo = a.fromUnix > b.fromUnix ? a.fromUnix : b.fromUnix;
  const ups = [a.toUnix, b.toUnix].filter((v) => v > 0n);
  const hi = ups.length === 0 ? 0n : ups.reduce((m, v) => (v < m ? v : m));
  if (hi > 0n && lo >= hi) return { fromUnix: hi, toUnix: hi };
  return { fromUnix: lo, toUnix: hi };
}

// parseRange reads a range from the URL (?from=2026-11-01&to=2026-11-30);
// null when either end is missing or not a real day.
export function parseRange(from: string | null | undefined, to: string | null | undefined): DayRange | null {
  const a = from ? fromIsoDate(from) : null;
  const b = to ? fromIsoDate(to) : null;
  return a && b ? dayRange(a, b) : null;
}

export const rangeParams = (r: DayRange) => ({ from: isoDate(r.from), to: isoDate(r.to) });

// rangeText is how a range reads on its button: "1–30 Nov 2026", one day
// "14 Des 2026".
export function rangeText(r: DayRange, lang: Lang): string {
  return compareYmd(r.from, r.to) === 0 ? formatShortDate(r.from, lang) : formatRange(r.from, r.to, lang);
}

// setRangeParams writes a page's period into its URL: the quick choice in
// `key` (dropped when it is the page's default) and, for a custom range, its
// two days in from / to.
export function setPeriodParams(p: URLSearchParams, key: string, value: string, fallback: string, range?: DayRange | null): URLSearchParams {
  const next = new URLSearchParams(p);
  if (value === fallback) next.delete(key);
  else next.set(key, value);
  if (value === CUSTOM && range) {
    const r = rangeParams(range);
    next.set("from", r.from);
    next.set("to", r.to);
  } else {
    next.delete("from");
    next.delete("to");
  }
  return next;
}
