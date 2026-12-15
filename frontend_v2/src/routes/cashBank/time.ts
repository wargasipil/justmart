import type { Ymd } from "@wargasipil/san-ui-kit";

// Local days and unix seconds for the money pages. The server speaks unix
// seconds; the pages think in the shop's local days (the browser's zone).
// Pure functions with no kit runtime import, so the unit tests run in node.

export interface Month {
  year: number;
  month: number;
}

export const ymdOf = (d: Date): Ymd => ({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() });

export const todayYmd = (now: Date = new Date()): Ymd => ymdOf(now);

export const unixOfDate = (d: Date) => Math.floor(d.getTime() / 1000);

// unixAt is a local wall-clock moment as unix seconds.
export const unixAt = (d: Ymd, hour = 0, minute = 0, second = 0) =>
  unixOfDate(new Date(d.year, d.month - 1, d.day, hour, minute, second));

// ymdOfUnix is the local day of a unix time; null for 0 (never).
export function ymdOfUnix(sec: bigint | number): Ymd | null {
  const n = Number(sec);
  if (!n) return null;
  return ymdOf(new Date(n * 1000));
}

export const sameDay = (a: Ymd, b: Ymd) => a.year === b.year && a.month === b.month && a.day === b.day;

const dayNo = (d: Ymd) => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000;

// daysFrom counts the days from a to b: 0 on the same day, 1 the next day,
// negative when b is before a.
export const daysFrom = (a: Ymd, b: Ymd) => dayNo(b) - dayNo(a);

// monthWindow is a calendar month as the server's [from, to) unix window.
export function monthWindow(m: Month): { from: number; to: number } {
  const next = m.month === 12 ? { year: m.year + 1, month: 1 } : { year: m.year, month: m.month + 1 };
  return { from: unixAt({ ...m, day: 1 }), to: unixAt({ ...next, day: 1 }) };
}

export const addMonth = (m: Month, n: number): Month => {
  const i = m.year * 12 + (m.month - 1) + n;
  return { year: Math.floor(i / 12), month: (i % 12) + 1 };
};

export const monthOf = (d: Ymd): Month => ({ year: d.year, month: d.month });

export const monthKey = (m: Month) => `${m.year}-${String(m.month).padStart(2, "0")}`;

// monthsBetween lists the months from `first` up to `last`, newest first (the
// statement's month menu: from the account's opening month to this month),
// at most `cap` of them.
export function monthsBetween(first: Month, last: Month, cap = 36): Month[] {
  const out: Month[] = [];
  for (let m = last; out.length < cap; m = addMonth(m, -1)) {
    out.push(m);
    if (m.year < first.year || (m.year === first.year && m.month <= first.month)) break;
  }
  return out;
}

// statementMoment is the moment a check of `day` is taken: the end of that
// day, or now when the day is today (the server refuses a future moment).
export function statementMoment(day: Ymd, now: Date = new Date()): number {
  if (sameDay(day, ymdOf(now))) return unixOfDate(now);
  return unixAt(day, 23, 59, 59);
}

// momentOfDay is when a form that asks only for the day books its row: now
// for today, local noon for an earlier day.
export function momentOfDay(day: Ymd, now: Date = new Date()): number {
  if (sameDay(day, ymdOf(now))) return unixOfDate(now);
  return unixAt(day, 12);
}

const pad = (n: number) => String(n).padStart(2, "0");

// timeText is "14:05" of a unix time.
export function timeText(sec: bigint | number): string {
  const d = new Date(Number(sec) * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
