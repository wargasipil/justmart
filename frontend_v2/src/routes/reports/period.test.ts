import { describe, expect, it } from "vitest";
import { periodOf, statementSheet, type StatementModel } from "@wargasipil/san-ui-kit";

import { csvOf } from "./csv";
import {
  balanceRange,
  closeThrough,
  fileName,
  flowRange,
  isFinal,
  isOver,
  readChoice,
  reopenThrough,
  unixOf,
  writeChoice,
} from "./period";

const dec2026 = periodOf("month", { year: 2026, month: 12, day: 13 });
const today = { year: 2026, month: 12, day: 14 };

describe("periods on the wire", () => {
  it("sends local midnights [first day, day after the last)", () => {
    expect(flowRange(dec2026)).toEqual({ from: unixOf({ year: 2026, month: 12, day: 1 }), to: unixOf({ year: 2027, month: 1, day: 1 }) });
    expect(unixOf({ year: 2026, month: 12, day: 1 })).toBe(new Date(2026, 11, 1).getTime() / 1000);
  });

  it("asks the balance sheet as of the day after, from 1 January", () => {
    expect(balanceRange(dec2026)).toEqual({
      asOf: unixOf({ year: 2027, month: 1, day: 1 }),
      periodStart: unixOf({ year: 2026, month: 1, day: 1 }),
    });
  });
});

describe("book closing", () => {
  it("is final when closed through the last day or later", () => {
    expect(isFinal(dec2026, "")).toBe(false);
    expect(isFinal(dec2026, "2026-12-30")).toBe(false);
    expect(isFinal(dec2026, "2026-12-31")).toBe(true);
    expect(isFinal(dec2026, "2027-01-31")).toBe(true);
  });

  it("closes through the last day and reopens from the first", () => {
    expect(closeThrough(dec2026)).toBe("2026-12-31");
    expect(reopenThrough(dec2026)).toBe("2026-11-30");
    expect(isOver(dec2026, today)).toBe(false);
    expect(isOver(periodOf("month", { year: 2026, month: 11, day: 1 }), today)).toBe(true);
  });
});

describe("period in the URL", () => {
  it("defaults to this month with compare on", () => {
    expect(readChoice(new URLSearchParams(""), today)).toEqual({ kind: "month", day: today, compare: true });
  });

  it("round-trips and keeps a future day at today", () => {
    const c = { kind: "week" as const, day: { year: 2026, month: 3, day: 4 }, compare: false };
    expect(readChoice(writeChoice(c), today)).toEqual(c);
    expect(readChoice(new URLSearchParams("kind=bad&date=2030-01-01"), today)).toEqual({ kind: "month", day: today, compare: true });
  });
});

describe("Excel export", () => {
  it("names the file by the period", () => {
    expect(fileName("laba-rugi", dec2026)).toBe("laba-rugi-2026-12.csv");
    expect(fileName("neraca", periodOf("year", today))).toBe("neraca-2026.csv");
    expect(fileName("arus-kas", periodOf("day", today))).toBe("arus-kas-2026-12-14.csv");
  });

  it("writes the sheet's values as CSV", () => {
    const model: StatementModel = {
      columns: [{ id: "now", label: "Des 2026" }],
      rows: [
        { kind: "line", id: "a", label: "Sewa, gedung", values: [-100] },
        { kind: "line", id: "b", label: "=HYPERLINK()", values: [50] },
        { kind: "total", id: "t", label: "Jumlah", sum: ["a", "b"] },
      ],
    };
    const lines = csvOf(statementSheet(model, { title: "Laba rugi" })).split("\r\n");
    expect(lines).toEqual(["Laba rugi", "", ",Des 2026", '"  Sewa, gedung",-100', "'  =HYPERLINK(),50", "Jumlah,-50"]);
  });
});
