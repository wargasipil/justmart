import { addDays, compareYmd, dateNames, fromIsoDate, isoDate, type Lang, weekday, type Ymd } from "@wargasipil/san-ui-kit";

import type { Body } from "../../../lib/metrics";
import { dayCount, dayMonth, type Range, shortRange } from "./period";

// The numbers of the Analitik page from the metrics (metrics/sales per sale,
// metrics/sales/items per line): the totals of a period and their change
// against the period of the same length before it (the tiles), and the period
// cut into days, weeks or months (the chart and the Harian table).

export type Grain = "day" | "week" | "month";
export const grains: readonly Grain[] = ["day", "week", "month"];

// groupOf is the metric group of a grain.
export const groupOf = (g: Grain) => (g === "day" ? "daily" : g === "week" ? "weekly" : "monthly") as "daily" | "weekly" | "monthly";

export interface Totals {
  // sold = the sales' revenue (fee included); cost = their cost of goods
  sales: number;
  cost: number;
  profit: number;
  tx: number;
  items: number;
  // perDay is the sales on an average day of the period.
  perDay: number;
  // refunds: the money refunded in the period (booked on the refund's day)
  // and how many sales.
  refunds: number;
  refundCount: number;
  // service: the service charge in the sales (a restaurant's "Pendapatan
  // servis", part of sales; 0 everywhere else).
  service: number;
}

// totalsOf reads a period's headline: Sales (revenue, cogs, profit, count),
// Product sales (units sold) and Refunds. With `lines` (a product filter)
// sold / cost / profit come from the product's lines instead (Product sales:
// item revenue, cogs, gross profit), and there is no transaction count.
export function totalsOf(sales: Body | undefined, items: Body | undefined, days: number, refunds?: Body, lines = false): Totals {
  const s = sales ?? {};
  const i = items ?? {};
  const revenue = lines ? (i.itemRevenue ?? 0) : (s.revenue ?? 0);
  return {
    sales: revenue,
    cost: lines ? (i.cogs ?? 0) : (s.cogs ?? 0),
    profit: lines ? (i.grossProfit ?? 0) : (s.profit ?? 0),
    tx: lines ? 0 : (s.salesCount ?? 0),
    items: i.qtySold ?? 0,
    perDay: days > 0 ? Math.round(revenue / days) : 0,
    refunds: refunds?.refundAmount ?? 0,
    refundCount: refunds?.refundCount ?? 0,
    service: lines ? 0 : (s.serviceCharge ?? 0),
  };
}

// change is the change against before in whole percent (9 for +9%); null when
// there is nothing before to compare with (null or zero).
export function change(now: number, before: number | null): number | null {
  if (before === null || before === 0) return null;
  return Math.round((now / before - 1) * 100);
}

export interface Compared {
  now: Totals;
  // before is the period of the same length just before; null while unknown.
  before: Totals | null;
}

export interface Bucket extends Range {
  key: string;
  sales: number;
  cost: number;
  profit: number;
  tx: number;
  items: number;
  refunds: number;
}

// bucketStart is the first day of the day's day, week (Monday) or month.
export function bucketStart(d: Ymd, grain: Grain): Ymd {
  if (grain === "day") return d;
  if (grain === "week") return addDays(d, 1 - weekday(d));
  return { ...d, day: 1 };
}

const nextStart = (d: Ymd, grain: Grain): Ymd => {
  if (grain === "day") return addDays(d, 1);
  if (grain === "week") return addDays(d, 7);
  return d.month === 12 ? { year: d.year + 1, month: 1, day: 1 } : { year: d.year, month: d.month + 1, day: 1 };
};

// bucketsOf turns the time spine (each period's first day, as the server keys
// it) and the figures of each key into the chart's and table's rows; the
// first and last period are cut to the range.
export function bucketsOf(
  spine: readonly string[],
  grain: Grain,
  r: Range,
  sales: Readonly<Record<string, Body>>,
  items: Readonly<Record<string, Body>>,
  refunds: Readonly<Record<string, Body>> = {},
  lines = false,
): Bucket[] {
  return spine.map((key) => {
    const first = fromIsoDate(key)!;
    const last = addDays(nextStart(first, grain), -1);
    const s = sales[key] ?? {};
    const i = items[key] ?? {};
    return {
      key,
      start: compareYmd(first, r.start) < 0 ? r.start : first,
      end: compareYmd(last, r.end) > 0 ? r.end : last,
      sales: lines ? (i.itemRevenue ?? 0) : (s.revenue ?? 0),
      cost: lines ? (i.cogs ?? 0) : (s.cogs ?? 0),
      profit: lines ? (i.grossProfit ?? 0) : (s.profit ?? 0),
      tx: lines ? 0 : (s.salesCount ?? 0),
      items: i.qtySold ?? 0,
      refunds: refunds[key]?.refundAmount ?? 0,
    };
  });
}

// spineOf lists every period of the range as the server keys it (the first
// may start before the range: its week or month does).
export function spineOf(r: Range, grain: Grain): string[] {
  const out: string[] = [];
  for (let i = 0, n = dayCount(r); i < n; i++) {
    const key = isoDate(bucketStart(addDays(r.start, i), grain));
    if (out[out.length - 1] !== key) out.push(key);
  }
  return out;
}

export type DailyKey = "date" | "sales" | "cost" | "profit" | "margin" | "tx" | "items" | "refunds";


// dailyValue is what a Harian table column sorts by.
export function dailyValue(b: Bucket, key: DailyKey): number {
  if (key === "date") return b.start.year * 10000 + b.start.month * 100 + b.start.day;
  if (key === "margin") return b.sales === 0 ? 0 : b.profit / b.sales;
  return b[key];
}

// bucketLabel is a bucket's short name under a chart bar: "1 Des", a week by
// its first day "7 Des", a month "Des".
export function bucketLabel(b: Bucket, grain: Grain, lang: Lang): string {
  return grain === "month" ? dateNames[lang].months[b.start.month - 1]! : dayMonth(b.start, lang);
}

// bucketName is a bucket's name in the table: "14 Des", "7–13 Des", "Desember 2026".
export function bucketName(b: Bucket, grain: Grain, lang: Lang): string {
  if (grain === "day") return dayMonth(b.start, lang);
  if (grain === "week") return shortRange(b, lang);
  return `${dateNames[lang].monthsLong[b.start.month - 1]} ${b.start.year}`;
}
