import { describe, expect, it } from "vitest";

import { absoluteRange, resolveRange } from "../dateRange";
import {
  MAX_RANGE_DAYS,
  addDays,
  bucketOfDay,
  daySpine,
  isDay,
  rangeTooLong,
  reportDays,
  spanDays,
  timeSpine,
} from "./period";

// The bucket rules are the backend's (internal/metric/buckets.go): a period is keyed by its first local day, a week
// starts on Monday. A key the browser builds that the server would not is refused with InvalidArgument.

describe("bucketOfDay", () => {
  it("keys a week by its Monday, whatever day of the week", () => {
    // 2026-12-07 is a Monday.
    expect(bucketOfDay("2026-12-07", "weekly")).toBe("2026-12-07");
    expect(bucketOfDay("2026-12-09", "weekly")).toBe("2026-12-07"); // Wednesday
    expect(bucketOfDay("2026-12-13", "weekly")).toBe("2026-12-07"); // Sunday is the week's LAST day
    expect(bucketOfDay("2026-12-14", "weekly")).toBe("2026-12-14");
  });

  it("keys a week across a year end by the Monday in the old year", () => {
    expect(bucketOfDay("2027-01-01", "weekly")).toBe("2026-12-28");
  });

  it("keys a month by its 1st, a year by 1 January, a day by itself", () => {
    expect(bucketOfDay("2026-12-31", "monthly")).toBe("2026-12-01");
    expect(bucketOfDay("2026-12-31", "yearly")).toBe("2026-01-01");
    expect(bucketOfDay("2026-12-31", "daily")).toBe("2026-12-31");
  });
});

describe("the time spine", () => {
  it("lists every day, both ends included, a leap day too", () => {
    expect(timeSpine("2026-02-27", "2026-03-02", "daily")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
    expect(timeSpine("2028-02-28", "2028-03-01", "daily")).toEqual(["2028-02-28", "2028-02-29", "2028-03-01"]);
  });

  it("starts a week, month or year on its first day even when the range starts later", () => {
    // 2026-12-09 is a Wednesday; its week started on Monday the 7th.
    expect(timeSpine("2026-12-09", "2026-12-22", "weekly")).toEqual(["2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(timeSpine("2026-11-15", "2027-01-10", "monthly")).toEqual(["2026-11-01", "2026-12-01", "2027-01-01"]);
    expect(timeSpine("2026-06-01", "2027-05-31", "yearly")).toEqual(["2026-01-01", "2027-01-01"]);
  });

  it("is one period for a single day, and nothing when the range is backwards", () => {
    expect(timeSpine("2026-12-09", "2026-12-09", "monthly")).toEqual(["2026-12-01"]);
    expect(timeSpine("2026-12-10", "2026-12-09", "daily")).toEqual([]);
  });

  it("holds a full year of days", () => {
    expect(timeSpine("2028-01-01", "2028-12-31", "daily")).toHaveLength(366);
  });
});

describe("days", () => {
  it("counts both ends", () => {
    expect(spanDays("2026-12-01", "2026-12-01")).toBe(1);
    expect(spanDays("2026-12-01", "2026-12-31")).toBe(31);
    expect(spanDays("2026-12-02", "2026-12-01")).toBe(0);
    expect(daySpine("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("knows a real day from a malformed or impossible one", () => {
    expect(isDay("2026-12-09")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
    expect(isDay("2026-02-29")).toBe(false);
    expect(isDay("2026-02-31")).toBe(false);
    expect(isDay("2026-12-9")).toBe(false);
    expect(isDay("yesterday")).toBe(false);
  });

  it("refuses a range longer than the server reads (366 days, both counted)", () => {
    expect(MAX_RANGE_DAYS).toBe(366);
    expect(rangeTooLong("2028-01-01", "2028-12-31")).toBe(false); // 366
    expect(rangeTooLong("2026-01-01", "2027-01-02")).toBe(true); // 367
  });
});

describe("reportDays", () => {
  const local = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h);

  it("reads a day-aligned [from, to) range as its days, the last one included", () => {
    expect(reportDays(absoluteRange(local(2026, 11, 1), local(2026, 12, 1)))).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(reportDays(absoluteRange(local(2026, 12, 9), local(2026, 12, 10)))).toEqual({ from: "2026-12-09", to: "2026-12-09" });
  });

  it("reads a range ending mid-day as the days it touches", () => {
    expect(reportDays(absoluteRange(local(2026, 12, 8, 22), local(2026, 12, 9, 3)))).toEqual({ from: "2026-12-08", to: "2026-12-09" });
  });

  it("reads the last 30 days as 30 days ending today", () => {
    const { from, to } = reportDays(resolveRange("30d"));
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

    expect(to).toBe(today);
    expect(spanDays(from, to)).toBe(30);
  });

  it("never reads a range that ends where it starts as backwards", () => {
    const at = local(2026, 12, 9, 10);

    expect(reportDays(absoluteRange(at, at))).toEqual({ from: "2026-12-09", to: "2026-12-09" });
  });
});
