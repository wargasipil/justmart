import { describe, expect, it } from "vitest";

import {
  averageOf,
  changeOf,
  compactParts,
  dayPoints,
  greetingOf,
  hourPoints,
  marginOf,
  overdueBills,
  ownerTodos,
  readPeriod,
  recentActivity,
  shiftTodos,
  weekPoints,
  windowsOf,
} from "./dashboard";

describe("dashboard periods and change", () => {
  it("compares today with the same weekday last week, 7 days with the 7 before, the month with the same days of last month @DASH-3", () => {
    expect(windowsOf("today", "2026-12-14")).toEqual({
      now: { from: "2026-12-14", to: "2026-12-14" },
      before: { from: "2026-12-07", to: "2026-12-07" },
    });
    expect(windowsOf("week", "2026-12-14")).toEqual({
      now: { from: "2026-12-08", to: "2026-12-14" },
      before: { from: "2026-12-01", to: "2026-12-07" },
    });
    expect(windowsOf("month", "2026-12-14")).toEqual({
      now: { from: "2026-12-01", to: "2026-12-14" },
      before: { from: "2026-11-01", to: "2026-11-14" },
    });
    // Cut to the shorter month; January compares with last year's December.
    expect(windowsOf("month", "2026-03-31").before).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(windowsOf("month", "2027-01-05").before).toEqual({ from: "2026-12-01", to: "2026-12-05" });

    expect(changeOf(112, 100)).toEqual({ percent: 12, trend: "up" });
    expect(changeOf(97, 100)).toEqual({ percent: 3, trend: "down" });
    expect(changeOf(100.4, 100)).toEqual({ percent: 0, trend: "flat" });
    // Nothing before to compare with: flat, never "+Infinity%".
    expect(changeOf(50, 0)).toEqual({ percent: 0, trend: "flat" });
    expect(marginOf(1_204_000, 4_812_000)).toBe(25);
    expect(averageOf(4_812_000, 52)).toBe(92_500);
    expect(readPeriod("week")).toBe("week");
    expect(readPeriod("nope")).toBe("today");
  });

  it("greets by the hour the Indonesian way", () => {
    expect([greetingOf(7), greetingOf(12), greetingOf(16), greetingOf(20)]).toEqual(["morning", "midday", "afternoon", "evening"]);
  });
});

describe("Perlu tindakan", () => {
  it("lists only what has something to do, red first, each with its page @DASH-4", () => {
    const todos = ownerTodos(
      { expired: 3, expiringMonth: 0, overdueBills: 8_400_000, overdueReceivables: undefined, lowStock: 23, poWaiting: 3, activeRx: 12 },
      true,
    );
    expect(todos.map((t) => [t.id, t.tone, t.href])).toEqual([
      ["expired", "urgent", "/inventory/batches"],
      ["overdueBills", "urgent", "/purchasing?q=action"],
      ["lowStock", "soon", "/notifications"],
      ["poWaiting", "soon", "/purchasing?q=sent"],
      ["activeRx", "info", "/prescriptions"],
    ]);
    expect(todos[1]!.value).toEqual({ money: 8_400_000 });
    // A retail shop has no prescriptions line.
    expect(ownerTodos({ activeRx: 12 }, false)).toEqual([]);
  });

  it("counts a supplier bill late only after its due date @DASH-5", () => {
    const res = overdueBills(
      [
        { outstanding: 5_000_000n, dueAt: "2026-12-10" },
        { outstanding: 3_400_000n, dueAt: "2026-12-13" },
        { outstanding: 1_000_000n, dueAt: "2026-12-14" }, // due today: not late yet
        { outstanding: 0n, dueAt: "2026-12-01" }, // paid
        { outstanding: 900_000n, dueAt: "" }, // no due date
      ],
      "2026-12-14",
    );
    expect(res).toEqual({ count: 2, amount: 8_400_000 });
  });
});

describe("the cashier's shift", () => {
  it("draws today's hours from the first sale (08 at the latest) to now, last week dashed @DASH-6", () => {
    const today = { "2026-12-14T09": 120_000, "2026-12-14T11": 80_000 };
    const lastWeek = { "2026-12-07T07": 10_000, "2026-12-07T09": 60_000 };
    const points = hourPoints(today, lastWeek, 11);
    expect(points.map((p) => p.label)).toEqual(["07", "08", "09", "10", "11"]);
    expect(points[2]).toEqual({ label: "09", value: 120_000, compare: 60_000 });
    expect(hourPoints({}, {}, 15).map((p) => p.label)[0]).toBe("08");

    expect(shiftTodos({ rxWaiting: 2, myUnpaid: 1 }, true).map((t) => [t.id, t.href])).toEqual([
      ["rxWaiting", "/prescriptions"],
      ["myUnpaid", "/orders?q=unpaid&p=all"],
    ]);
    expect(shiftTodos({ rxWaiting: 2, myUnpaid: 0 }, false)).toEqual([]);
  });

  it("labels 7 days by weekday and longer runs by the day of the month", () => {
    const byDay = { "2026-12-14": 5, "2026-12-07": 3 };
    const week = weekPoints("2026-12-14", byDay, "en");
    expect(week).toHaveLength(7);
    expect(week[6]).toEqual({ label: "Mon", value: 5, compare: 3 });
    expect(dayPoints({ from: "2026-12-01", to: "2026-12-14" }, byDay, "id").map((p) => p.label).slice(-2)).toEqual(["13", "14"]);
  });
});

describe("recent activity and short money", () => {
  it("keeps the newest few, newest first", () => {
    const a = (id: string, at: number) => ({ id, kind: "sold" as const, who: "Dewi", what: id, at, href: "/" });
    expect(recentActivity([a("a", 10), a("b", 30), a("c", 0), a("d", 20)], 2).map((x) => x.id)).toEqual(["b", "d"]);
  });

  it("writes money short with three digits at most", () => {
    expect(compactParts(4_812_000, "id")).toEqual({ n: "4,81", scale: "million" });
    expect(compactParts(2_450_000, "en")).toEqual({ n: "2.45", scale: "million" });
    expect(compactParts(936_000, "id")).toEqual({ n: "936", scale: "thousand" });
    expect(compactParts(1_200_000, "id")).toEqual({ n: "1,2", scale: "million" });
  });
});
