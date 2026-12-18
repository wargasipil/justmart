import { describe, expect, it } from "vitest";

import type { Ymd } from "@wargasipil/san-ui-kit";

const ymd = (year: number, month: number, day: number): Ymd => ({ year, month, day });

import { CUSTOM, dayRange, intersect, localWindow, parseRange, rangeText, setPeriodParams, utcWindow } from "./period";

const sec = (d: Date) => BigInt(Math.floor(d.getTime() / 1000));
const utc = (y: number, m: number, d: number) => BigInt(Date.UTC(y, m - 1, d) / 1000);

describe("find by date: a range of one's own", () => {
  it("covers its days, both ends included, from local midnight to the midnight after; picks in either order @DATE-1", () => {
    const r = dayRange(ymd(2026, 11, 30), ymd(2026, 11, 1));
    expect(r).toEqual({ from: ymd(2026, 11, 1), to: ymd(2026, 11, 30) });
    expect(localWindow(r)).toEqual({ fromUnix: sec(new Date(2026, 10, 1)), toUnix: sec(new Date(2026, 11, 1)) });
    // one day is that day; a range over the year end ends on 1 January
    expect(localWindow(dayRange(ymd(2026, 12, 31), ymd(2026, 12, 31)))).toEqual({
      fromUnix: sec(new Date(2026, 11, 31)),
      toUnix: sec(new Date(2027, 0, 1)),
    });
    expect(rangeText(r, "id")).toMatch(/1.*30 Nov 2026/);
    expect(rangeText(dayRange(ymd(2026, 12, 14), ymd(2026, 12, 14)), "id")).toBe("14 Des 2026");
  });

  it("a date column (expiry) is read at UTC midnight; two windows meet where they overlap, never widen @DATE-2", () => {
    const r = dayRange(ymd(2027, 3, 1), ymd(2027, 3, 31));
    expect(utcWindow(r)).toEqual({ fromUnix: utc(2027, 3, 1), toUnix: utc(2027, 4, 1) });
    // open ends take the other window's end
    expect(intersect({ fromUnix: 0n, toUnix: 100n }, { fromUnix: 50n, toUnix: 0n })).toEqual({ fromUnix: 50n, toUnix: 100n });
    expect(intersect({ fromUnix: 0n, toUnix: 0n }, { fromUnix: 10n, toUnix: 20n })).toEqual({ fromUnix: 10n, toUnix: 20n });
    // no overlap: an empty window (from = to), which the server answers with no rows
    const none = intersect({ fromUnix: 0n, toUnix: 100n }, { fromUnix: 200n, toUnix: 300n });
    expect(none.fromUnix).toBe(none.toUnix);
    expect(none.toUnix).toBeGreaterThan(0n);
  });

  it("lives in the URL as ?p=custom&from=&to=; a quick choice drops the days, a broken day is ignored @DATE-3", () => {
    const r = dayRange(ymd(2026, 11, 1), ymd(2026, 11, 30));
    const on = setPeriodParams(new URLSearchParams("q=done"), "p", CUSTOM, "today", r);
    expect(on.toString()).toBe("q=done&p=custom&from=2026-11-01&to=2026-11-30");
    expect(parseRange(on.get("from"), on.get("to"))).toEqual(r);
    const back = setPeriodParams(on, "p", "today", "today");
    expect(back.toString()).toBe("q=done");
    expect(parseRange("2026-02-30", "2026-03-01")).toBeNull();
    expect(parseRange(null, "2026-03-01")).toBeNull();
    // ends swapped by hand still read in order
    expect(parseRange("2026-11-30", "2026-11-01")).toEqual(r);
  });
});
