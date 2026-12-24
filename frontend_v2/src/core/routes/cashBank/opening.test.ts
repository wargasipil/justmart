import { describe, expect, it } from "vitest";

import { openingOf } from "./opening";

const e = (amount: number, at: number, o: { rev?: string; by?: string } = {}) => ({
  amount: BigInt(amount),
  occurredAt: BigInt(at),
  reversalOfId: o.rev ?? "",
  reversedById: o.by ?? "",
});

describe("openingOf", () => {
  it("reads the opening in force after corrections", () => {
    // created at 0 on day 100, set to 500k on day 90, then corrected to 250k
    const rows = [e(0, 100), e(500_000, 90, { by: "r1" }), e(-500_000, 90, { rev: "o2" }), e(250_000, 90)];
    expect(openingOf(rows, 1n)).toEqual({ balance: 250_000n, at: 90n });
  });

  it("an account opened at 0 shows 0 on its own day, else the account's creation", () => {
    expect(openingOf([e(0, 100)], 1n)).toEqual({ balance: 0n, at: 100n });
    expect(openingOf([], 7n)).toEqual({ balance: 0n, at: 7n });
  });

  it("an opening set back to 0 keeps the first 0 row's day", () => {
    expect(openingOf([e(0, 100), e(300, 80, { by: "x" }), e(-300, 80, { rev: "y" })], 1n)).toEqual({ balance: 0n, at: 100n });
  });
});
