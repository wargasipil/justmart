import { describe, expect, it } from "vitest";

import { DEFAULT_TICK_COUNT, valueTickCount, wholeTickCount } from "./chartTicks";

const day = (refunds: number, restocked = 0) => ({ day: "2026-12-01", refunds, restocked });

describe("wholeTickCount", () => {
  it("fits one tick per whole step when the figures are small", () => {
    expect(wholeTickCount([day(0), day(1)], ["refunds"])).toBe(2); // 0, 1: one refund fills the chart
    expect(wholeTickCount([day(2), day(0)], ["refunds"])).toBe(3); // 0, 1, 2
    expect(wholeTickCount([day(3)], ["refunds"])).toBe(4); // 0..3
    expect(wholeTickCount([day(4)], ["refunds"])).toBe(5); // 0..4
  });

  it("keeps Recharts' five ticks once the span is wider", () => {
    expect(wholeTickCount([day(7)], ["refunds"])).toBe(DEFAULT_TICK_COUNT);
    expect(wholeTickCount([day(1_250_000)], ["refunds"])).toBe(DEFAULT_TICK_COUNT); // Rupiah
  });

  it("reads every series of the chart", () => {
    expect(wholeTickCount([day(1, 2), day(0, 1)], ["refunds", "restocked"])).toBe(3);
    expect(wholeTickCount([day(1, 2)], ["refunds"])).toBe(2); // a series not drawn doesn't stretch the axis
  });

  it("counts the steps below zero too (a refund day's negative sales)", () => {
    expect(wholeTickCount([{ sales: -1 }, { sales: 2 }], ["sales"])).toBe(4); // -1, 0, 1, 2
    expect(wholeTickCount([{ sales: -1 }], ["sales"])).toBe(2); // -1, 0
  });

  it("never asks for fewer than two ticks, and skips what is not a number", () => {
    expect(wholeTickCount([], ["refunds"])).toBe(2);
    expect(wholeTickCount([day(0)], ["refunds"])).toBe(2);
    expect(wholeTickCount([{ refunds: "—" }, { refunds: "2" }], ["refunds"])).toBe(3);
  });
});

describe("valueTickCount", () => {
  it("leaves a decimal axis at Recharts' default", () => {
    expect(valueTickCount([day(1)], ["refunds"], true)).toBe(DEFAULT_TICK_COUNT);
    expect(valueTickCount([day(1)], ["refunds"], false)).toBe(2);
  });
});
