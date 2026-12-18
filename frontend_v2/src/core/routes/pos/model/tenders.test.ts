import { describe, expect, it } from "vitest";

import { TenderMethod } from "@gen/pos_iface/v1/sale_pb";

import { fillLast, splitChange, splitLeft, splitProblem, splitStart, tenderRequest } from "./tenders";

describe("Bagi bayar (split payment)", () => {
  it("starts half cash, half QRIS, the cash half rounded to a hundred, and checks the parts @RESTO-43", () => {
    const ts = splitStart(115_500);
    expect(ts.map((t) => [t.kind, t.amount])).toEqual([
      ["cash", 57_800],
      ["qris", 57_700],
    ]);
    expect(splitLeft(115_500, ts)).toBe(0);
    expect(splitProblem(115_500, ts)).toBeNull();

    expect(splitProblem(115_500, [{ kind: "cash", amount: 50_000, received: null }, { kind: "qris", amount: 40_000, received: null }])).toBe("under");
    expect(splitProblem(115_500, [{ kind: "cash", amount: 80_000, received: null }, { kind: "qris", amount: 40_000, received: null }])).toBe("over");
    expect(splitProblem(100, [{ kind: "cash", amount: 50, received: null }, { kind: "cash", amount: 50, received: null }])).toBe("twoCash");
    expect(splitProblem(100, [{ kind: "cash", amount: 50, received: 40 }, { kind: "card", amount: 50, received: null }])).toBe("short");
    expect(splitProblem(100, [{ kind: "qris", amount: null, received: null }])).toBe("missing");
    expect(splitProblem(0, [])).toBe("empty");
  });

  it("lets the last part take the rest, gives change from the cash part and builds the request @RESTO-43", () => {
    const ts = fillLast(115_500, [
      { kind: "cash", amount: 50_000, received: 60_000 },
      { kind: "qris", amount: 40_000, received: null },
      { kind: "card", amount: null, received: null },
    ]);
    expect(ts[2]!.amount).toBe(25_500);
    expect(splitChange(ts)).toBe(10_000);
    expect(tenderRequest(ts)).toEqual([
      { method: TenderMethod.CASH, amount: 50_000n, received: 60_000n },
      { method: TenderMethod.QRIS, amount: 40_000n, received: 0n },
      { method: TenderMethod.CARD, amount: 25_500n, received: 0n },
    ]);
  });
});
