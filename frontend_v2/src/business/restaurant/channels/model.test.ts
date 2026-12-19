import { describe, expect, it } from "vitest";

import { bpOf, channelPrice, commissionOf, draftProblem, EMPTY_DRAFT, inputOf, NEW_ACCOUNT, netPerPortion, pctOf, pricesToSave, priceDraftOf } from "./model";

describe("ojol channels", () => {
  it("prices a menu item on a channel like the server: Kasir price + markup, rounded @RESTO-108", () => {
    expect(channelPrice(32_000, 1900, 500)).toBe(38_000);
    expect(channelPrice(32_000, 1600, 500)).toBe(37_000);
    expect(channelPrice(25_000, 500, 500)).toBe(26_500);
    expect(channelPrice(12_345, 0, 500)).toBe(12_345);
  });

  it("shows the profit per portion after the commission, its fee and the HPP @RESTO-108", () => {
    // The mockup: GoFood Rp 38.000, 20% + Rp 1.000, HPP Rp 9.745 -> Rp 19.655.
    expect(commissionOf(38_000, 2000, 1000)).toBe(8_600);
    expect(netPerPortion({ price: 38_000n, commissionBp: 2000, commissionFee: 1000n }, 9_745)).toBe(19_655);
    expect(netPerPortion({ price: 38_000n, commissionBp: 2000, commissionFee: 1000n }, null)).toBeNull();
    expect(commissionOf(500, 2000, 1000)).toBe(500);
  });

  it("reads and writes percentages in the form @RESTO-108", () => {
    expect(bpOf("19")).toBe(1900);
    expect(bpOf("12,5")).toBe(1250);
    expect(bpOf("12.25")).toBe(1225);
    expect(bpOf("")).toBe(0);
    expect(bpOf("abc")).toBeNaN();
    expect(pctOf(1250, "id")).toBe("12,5");
    expect(pctOf(1900, "en")).toBe("19");
    expect(draftProblem({ ...EMPTY_DRAFT, name: " " })).toBe("name");
    expect(draftProblem({ ...EMPTY_DRAFT, name: "GoFood", markupPct: "x" })).toBe("markup");
    expect(draftProblem({ ...EMPTY_DRAFT, name: "GoFood", commissionPct: "101" })).toBe("commission");
    expect(draftProblem({ ...EMPTY_DRAFT, name: "GoFood", account: null })).toBe("account");
    const input = inputOf({ ...EMPTY_DRAFT, name: " GoFood ", markupPct: "19", fee: 1000, account: NEW_ACCOUNT });
    expect(input).toMatchObject({ name: "GoFood", markupBp: 1900, commissionBp: 2000, commissionFee: 1000n, newAccount: true, accountId: "" });
  });

  it("saves only the channel prices that changed, empty = back to the markup @RESTO-108", () => {
    const rows = [
      { channelId: "gf", price: 38_000n, own: false },
      { channelId: "gr", price: 36_000n, own: true },
    ];
    const d = priceDraftOf(rows);
    expect(d).toEqual({ gf: "", gr: "36000" });
    expect(pricesToSave(rows, d)).toEqual([]);
    expect(pricesToSave(rows, { gf: "39500", gr: "" })).toEqual([
      { channelId: "gf", price: 39_500n },
      { channelId: "gr", price: 0n },
    ]);
  });
});
