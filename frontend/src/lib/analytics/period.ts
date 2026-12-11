// DAYS, PERIODS AND THE REPORT'S RANGE (CLAUDE.md "Analytics revamp").
//
// A metric reads whole LOCAL calendar days: its date filter is two `YYYY-MM-DD` days, both inclusive, at most
// MAX_RANGE_DAYS apart. A time group's row is keyed by its period's first day (a week starts on Monday). These match
// backend/internal/metric (buckets.go, request.go) rule for rule; the server rejects anything else.
//
// Day arithmetic runs on the day STRINGS in UTC, as the backend does: a calendar day carries no zone, and UTC has no
// daylight saving to skip or repeat an hour. Only `reportDays` touches the local clock, to turn the picker's instants
// into the shop's days.

import { type DateRange, formatDateOnly } from "../dateRange";
import type { TimeGroup } from "./catalogue";

/** How long a range may be, both days counted: 366, so a leap year fits (metric.MaxRangeDays). */
export const MAX_RANGE_DAYS = 366;

/** A calendar day: `2026-12-09`. */
export const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const DAY_MS = 86_400_000;

function utcOf(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

function dayOfUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Whether `s` is a real calendar day (`2026-02-31` is not). */
export function isDay(s: string): boolean {
  if (!DAY_RE.test(s)) return false;
  const ms = utcOf(s);

  return !Number.isNaN(ms) && dayOfUtc(ms) === s;
}

export function addDays(day: string, n: number): string {
  return dayOfUtc(utcOf(day) + n * DAY_MS);
}

/** Days from `from` to `to`, both counted; 0 when `to` is before `from`. */
export function spanDays(from: string, to: string): number {
  const span = Math.round((utcOf(to) - utcOf(from)) / DAY_MS) + 1;

  return span > 0 ? span : 0;
}

/** Every day from `from` to `to`, both included, oldest first. */
export function daySpine(from: string, to: string): string[] {
  const span = spanDays(from, to);
  const start = utcOf(from);

  return Array.from({ length: span }, (_, i) => dayOfUtc(start + i * DAY_MS));
}

/** The period of `group` holding `day`, as its first day: a week's Monday, a month's 1st, a year's 1 January. */
export function bucketOfDay(day: string, group: TimeGroup): string {
  if (group === "weekly") {
    const d = new Date(utcOf(day));
    const back = (d.getUTCDay() + 6) % 7; // Monday 0 … Sunday 6

    return addDays(day, -back);
  }
  if (group === "monthly") return `${day.slice(0, 7)}-01`;
  if (group === "yearly") return `${day.slice(0, 4)}-01-01`;

  return day;
}

/**
 * THE TIME SPINE — every period the range touches, oldest first, a quiet one included (so a missing row never reads
 * as one that failed to load). The first key may be before `from`: the week, month or year `from` falls in starts
 * earlier, and the server keys that row by its first day all the same.
 */
export function timeSpine(from: string, to: string, group: TimeGroup): string[] {
  const out: string[] = [];
  for (const day of daySpine(from, to)) {
    const bucket = bucketOfDay(day, group);
    if (out[out.length - 1] !== bucket) out.push(bucket);
  }

  return out;
}

/**
 * The local days a picker range covers, both inclusive. The picker's ranges are `[from, to)` instants, so the last
 * day is the one holding the instant just before `to`; a sub-day range (Last 1 hour) reads the day(s) it touches.
 */
export function reportDays(range: DateRange): { from: string; to: string } {
  const from = new Date(range.fromUnix * 1000);
  const lastInstant = Math.max(range.fromUnix, range.toUnix - 1);

  return { from: formatDateOnly(from), to: formatDateOnly(new Date(lastInstant * 1000)) };
}

/** A range the server refuses for its length: the page says why instead of sending it. */
export function rangeTooLong(from: string, to: string): boolean {
  return spanDays(from, to) > MAX_RANGE_DAYS;
}
