import { describe, expect, it } from "vitest";

import { CASHIER_PERIODS, grainOf, PERIODS, readPeriod, seriesPoints, windowsOf } from "./dashboard";

describe("a cashier's longer periods (Kinerja saya)", () => {
  it("looks back over last month, 90 days and this year, in days, weeks or months @DASH-11", () => {
    // only a cashier gets the longer choices; the owner's stay three
    expect(PERIODS).toEqual(["today", "week", "month"]);
    expect(CASHIER_PERIODS).toEqual(["today", "week", "month", "lastMonth", "last90", "year"]);
    expect(readPeriod("year", CASHIER_PERIODS)).toBe("year");
    expect(readPeriod("year")).toBe("today");

    expect(windowsOf("lastMonth", "2026-12-14").now).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(windowsOf("lastMonth", "2027-01-05")).toEqual({
      now: { from: "2026-12-01", to: "2026-12-31" },
      before: { from: "2026-11-01", to: "2026-11-30" },
    });
    expect(windowsOf("last90", "2026-12-14").now).toEqual({ from: "2026-09-16", to: "2026-12-14" });
    expect(windowsOf("year", "2026-12-14").now).toEqual({ from: "2026-01-01", to: "2026-12-14" });

    // hours today, days up to a month, weeks over 90 days, months over the year
    expect(CASHIER_PERIODS.map(grainOf)).toEqual(["hour", "day", "day", "day", "week", "month"]);

    // the chart reads the server's buckets in their order
    expect(seriesPoints([{ key: "2026-W49", value: 5 }, { key: "2026-W50", value: 7 }], "week", "id", "Mg ")).toEqual([
      { label: "Mg 49", value: 5 },
      { label: "Mg 50", value: 7 },
    ]);
    expect(seriesPoints([{ key: "2026-11", value: 1 }, { key: "2026-12", value: 2 }], "month", "en", "W").map((p) => p.label)).toEqual(["Nov", "Dec"]);
    expect(seriesPoints([{ key: "2026-11-03", value: 4 }], "day", "id", "Mg ")).toEqual([{ label: "3", value: 4 }]);
  });
});
