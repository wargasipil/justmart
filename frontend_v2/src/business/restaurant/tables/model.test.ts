import { describe, expect, it } from "vitest";

import { backOne, billOwed, cardState, equalParts, evenly, lineStatus, minutesOpen, moveOne, nextTableName, planLines, planTotals, splitProblem } from "./model";

const t = (billCount: number, openedAt: number) => ({ billCount, openedAt: BigInt(openedAt) });

describe("Meja model", () => {
  it("cards: free, taken, open too long; equal parts; dish status; Pisah bill plan @RESTO-81", () => {
    const now = 10_000;
    expect(cardState(t(0, 0), now, 90)).toBe("free");
    expect(cardState(t(1, now - 38 * 60), now, 90)).toBe("taken");
    expect(cardState(t(2, now - 96 * 60), now, 90)).toBe("long");
    expect(minutesOpen(t(1, now - 96 * 60 - 30), now)).toBe(96);

    expect(equalParts(324_450, 5)).toEqual([64_890, 64_890, 64_890, 64_890, 64_890]);
    expect(evenly(equalParts(324_450, 5))).toBe(true);
    expect(equalParts(10_000, 3)).toEqual([3_334, 3_333, 3_333]);
    expect(equalParts(0, 3)).toEqual([]);

    expect(lineStatus({ qty: 2, firedQty: 0 })).toBe("new");
    expect(lineStatus({ qty: 2, firedQty: 2 })).toBe("kitchen");
    expect(lineStatus({ qty: 3, firedQty: 2 })).toBe("partly");

    const items = [
      { id: "nasi", qty: 2, lineTotal: 72_000n },
      { id: "teh", qty: 3, lineTotal: 54_000n },
    ];
    let plan = moveOne({}, items[0]!);
    plan = moveOne(plan, items[0]!);
    plan = moveOne(plan, items[0]!); // only 2 portions
    expect(plan).toEqual({ nasi: 2 });
    expect(splitProblem(items, plan)).toBe("");
    expect(planTotals(items, plan)).toEqual({ stay: 54_000, move: 72_000, stayQty: 3, moveQty: 2 });
    plan = moveOne(plan, items[1]!);
    plan = moveOne(plan, items[1]!);
    plan = moveOne(plan, items[1]!);
    expect(splitProblem(items, plan)).toBe("all");
    plan = backOne(backOne(plan, "nasi"), "nasi");
    expect(planLines(plan)).toEqual([{ itemId: "teh", qty: 3 }]);
    expect(splitProblem(items, {})).toBe("nothing");

    expect(billOwed({ total: 10_000n, splitParts: 3, tenders: [{ partNo: 1, amount: 3_334n }] as never })).toBe(6_666);
    expect(nextTableName(["1", "2", "10", "T1"])).toBe("11");
    expect(nextTableName([])).toBe("1");
  });
});
